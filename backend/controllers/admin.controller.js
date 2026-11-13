const Order = require('../models/Order.model');
const Product = require('../models/Product.Model');
const User = require('../models/user.Model');
const StockMovement = require('../models/StockMovement.model');
const Category = require('../models/Category.model');
const slugify = require('slugify');
const Payment = require('../models/Payment.model');
const { changeStock, setStock, restoreStock } = require('../utils/inventory');
const { refundPayment, refundable } = require('../utils/refunds');
const { cancelRazorpayOrder } = require('../utils/razorpayOrders');

const STATUSES = ['pending', 'paid', 'shipped', 'delivered', 'cancelled'];
const PAYMENT_STATUSES = ['pending', 'success', 'failed', 'refunded', 'partially_refunded'];

// Allowed status transitions
const TRANSITIONS = {
  pending: ['paid', 'shipped', 'cancelled'],
  paid: ['shipped', 'cancelled'],
  shipped: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /api/admin/orders?status=&paymentStatus=&from=&to=&search=&page=&limit=
const getAllOrders = async (req, res) => {
  try {
    const { status, paymentStatus, paymentMethod, from, to, search } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 10, 1), 100);

    const filter = {};
    if (STATUSES.includes(status)) filter.status = status;
    if (PAYMENT_STATUSES.includes(paymentStatus)) filter.paymentStatus = paymentStatus;
    if (['upi', 'cod', 'whatsapp', 'razorpay'].includes(paymentMethod)) filter.paymentMethod = paymentMethod;

    const range = {};
    if (from && !isNaN(new Date(from))) range.$gte = new Date(from);
    if (to && !isNaN(new Date(to))) {
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      range.$lte = end;
    }
    if (Object.keys(range).length) filter.createdAt = range;

    if (search && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      const users = await User.find({ $or: [{ name: rx }, { email: rx }] }).select('_id');
      filter.$or = [
        { orderId: rx },
        { utr: rx },
        { 'shippingAddress.fullName': rx },
        { 'shippingAddress.phone': rx },
        { user: { $in: users.map((u) => u._id) } },
      ];
    }

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .populate('user', 'name email Phonenumber')
        .populate('items.product', 'name images')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Order.countDocuments(filter),
    ]);

    res.json({ orders, total, page, pages: Math.ceil(total / limit) || 1 });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

const getOrderById = async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId })
      .populate('user', 'name email Phonenumber')
      .populate('items.product', 'name images')
      .populate('statusHistory.changedBy', 'name');
    if (!order) return res.status(404).json({ msg: 'Order not found' });

    let payment = null;
    if (order.paymentMethod === 'razorpay') {
      const p = await Payment.findOne({ order: order._id });
      if (p) {
        payment = {
          status: p.status,
          razorpayOrderId: p.razorpayOrderId,
          razorpayPaymentId: p.razorpayPaymentId,
          amountPaise: p.amountPaise,
          refundedPaise: p.refundedPaise || 0,
          refundablePaise: refundable(p),
          refunds: p.refunds,
          lateCapture: p.lateCapture,
          needsAdminReview: p.needsAdminReview,
        };
      }
    }
    res.json({ order, payment });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// POST /api/admin/orders/:orderId/refund  { amountPaise?, reason? }
// amountPaise (integer, paise) omitted = refund the full remaining balance
const refundOrder = async (req, res) => {
  try {
    const { amountPaise, reason } = req.body;
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ msg: 'Order not found' });
    if (order.paymentMethod !== 'razorpay') {
      return res.status(400).json({ msg: 'Only Razorpay orders can be refunded here', code: 'not_razorpay' });
    }

    const payment = await Payment.findOne({ order: order._id });
    if (!payment) return res.status(404).json({ msg: 'Payment not found', code: 'payment_not_found' });

    let amount;
    if (amountPaise === undefined || amountPaise === null || amountPaise === '') {
      amount = refundable(payment);
    } else {
      amount = Number(amountPaise);
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      return res.status(400).json({
        msg: amount === 0 ? 'Nothing left to refund' : 'amountPaise must be a positive whole number of paise',
        code: 'invalid_amount',
      });
    }

    const result = await refundPayment(payment._id, amount, {
      source: 'admin',
      reason: typeof reason === 'string' ? reason : '',
      requestedBy: req.user.id,
    });
    if (!result.ok) {
      return res.status(result.http).json({ msg: result.msg, code: result.code, refundablePaise: result.refundablePaise });
    }

    const fresh = await Order.findById(order._id).select('orderId status paymentStatus');
    res.status(201).json({
      msg: 'Refund initiated',
      refund: result.refund,
      paymentStatus: result.payment.status,
      orderPaymentStatus: fresh.paymentStatus,
      refundedPaise: result.payment.refundedPaise,
      refundablePaise: refundable(result.payment),
    });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// PATCH /api/admin/orders/:orderId/status  { status, note, courier, trackingNumber }
const updateOrderStatus = async (req, res) => {
  try {
    const { status, note, courier, trackingNumber } = req.body;
    if (!STATUSES.includes(status)) {
      return res.status(400).json({ msg: 'Invalid status' });
    }

    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ msg: 'Order not found' });

    if (order.status === status) {
      return res.status(400).json({ msg: `Order is already ${status}` });
    }
    if (!TRANSITIONS[order.status].includes(status)) {
      return res.status(400).json({ msg: `Cannot change order from ${order.status} to ${status}` });
    }
    // Unpaid orders can't be shipped, except cash on delivery (paid at delivery)
    if (order.status === 'pending' && status === 'shipped' && order.paymentMethod !== 'cod') {
      return res.status(400).json({ msg: 'Cannot ship an order that has not been paid' });
    }
    // Razorpay orders are marked paid only by the verified payment flow
    if (status === 'paid' && order.paymentMethod === 'razorpay') {
      return res.status(400).json({ msg: 'Razorpay orders are marked paid automatically' });
    }

    // Razorpay: unpaid orders are cancelled atomically; paid orders are refunded in full first
    if (status === 'cancelled' && order.paymentMethod === 'razorpay') {
      const result = await cancelRazorpayOrder(order._id, { note: note || 'Cancelled by admin', changedBy: req.user.id });
      if (!result.ok) return res.status(result.http).json({ msg: result.msg, code: result.code });
      return res.json({ msg: 'Order status updated', order: result.order });
    }

    if (status === 'paid') {
      order.paymentStatus = 'success';
      order.paidAt = order.paidAt || new Date();
    }
    if (status === 'shipped') {
      order.shippedAt = new Date();
      if (courier !== undefined) order.courier = String(courier).trim();
      if (trackingNumber !== undefined) order.trackingNumber = String(trackingNumber).trim();
    }
    if (status === 'delivered') {
      order.deliveredAt = new Date();
      // Cash on delivery is collected at delivery time
      if (order.paymentMethod === 'cod' && order.paymentStatus !== 'success') {
        order.paymentStatus = 'success';
        order.paidAt = new Date();
      }
    }
    if (status === 'cancelled') {
      if (order.paymentStatus === 'pending') order.paymentStatus = 'failed';
      // Return the held stock (once)
      if (order.stockDeducted) {
        order.stockDeducted = false;
        await restoreStock(order.items, order.orderId, 'Cancelled by admin');
      }
    }

    order.status = status;
    order.statusHistory.push({ status, note: note || '', changedBy: req.user.id });
    await order.save();

    res.json({ msg: 'Order status updated', order });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// PATCH /api/admin/orders/:orderId/payment  { action: 'approve' | 'reject', note }
const verifyPayment = async (req, res) => {
  try {
    const { action, note } = req.body;
    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ msg: "action must be 'approve' or 'reject'" });
    }

    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ msg: 'Order not found' });

    if (order.paymentMethod === 'razorpay') {
      return res.status(400).json({ msg: 'Razorpay payments are verified automatically' });
    }
    if (['cancelled', 'delivered'].includes(order.status)) {
      return res.status(400).json({ msg: `Cannot verify payment on a ${order.status} order` });
    }
    if (order.paymentStatus === 'success' && action === 'approve') {
      return res.status(400).json({ msg: 'Payment already verified' });
    }

    if (action === 'approve') {
      order.paymentStatus = 'success';
      order.paidAt = new Date();
      if (order.status === 'pending') order.status = 'paid';
      order.statusHistory.push({ status: 'paid', note: note || 'Payment verified', changedBy: req.user.id });
    } else {
      order.paymentStatus = 'failed';
      order.statusHistory.push({ status: order.status, note: note || 'Payment rejected', changedBy: req.user.id });
    }

    await order.save();
    res.json({ msg: action === 'approve' ? 'Payment verified' : 'Payment rejected', order });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// PATCH /api/admin/orders/:orderId/meta  { adminNotes, courier, trackingNumber }
const updateOrderMeta = async (req, res) => {
  try {
    const { adminNotes, courier, trackingNumber } = req.body;
    const update = {};
    if (adminNotes !== undefined) update.adminNotes = String(adminNotes);
    if (courier !== undefined) update.courier = String(courier).trim();
    if (trackingNumber !== undefined) update.trackingNumber = String(trackingNumber).trim();

    const order = await Order.findOneAndUpdate(
      { orderId: req.params.orderId },
      { $set: update },
      { new: true }
    );
    if (!order) return res.status(404).json({ msg: 'Order not found' });
    res.json({ msg: 'Order updated', order });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

const pad = (n) => String(n).padStart(2, '0');
const keyFor = (d, monthly) =>
  monthly ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}` : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// GET /api/admin/stats?range=week|month|year
const getStats = async (req, res) => {
  try {
    const range = ['week', 'month', 'year'].includes(req.query.range) ? req.query.range : 'month';
    const monthly = range === 'year';
    const now = new Date();
    const since = new Date(now);
    if (range === 'week') since.setDate(now.getDate() - 6);
    else if (range === 'month') since.setDate(now.getDate() - 29);
    else {
      since.setDate(1);
      since.setMonth(now.getMonth() - 11);
    }
    since.setHours(0, 0, 0, 0);

    // Revenue = verified payments on non-cancelled orders
    const revenueMatch = { paymentStatus: 'success', status: { $ne: 'cancelled' } };

    const [statusAgg, revenueAgg, series, topProducts, customers, lowStock, recentOrders, awaitingVerification] =
      await Promise.all([
        Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, value: { $sum: '$totalAmount' } } }]),
        Order.aggregate([
          { $match: revenueMatch },
          { $group: { _id: null, revenue: { $sum: '$totalAmount' }, count: { $sum: 1 } } },
        ]),
        Order.aggregate([
          { $match: { ...revenueMatch, createdAt: { $gte: since } } },
          {
            $group: {
              _id: { $dateToString: { format: monthly ? '%Y-%m' : '%Y-%m-%d', date: '$createdAt' } },
              revenue: { $sum: '$totalAmount' },
              orders: { $sum: 1 },
            },
          },
        ]),
        Order.aggregate([
          { $match: { status: { $ne: 'cancelled' } } },
          { $unwind: '$items' },
          {
            $group: {
              _id: '$items.product',
              sold: { $sum: '$items.quantity' },
              revenue: { $sum: { $multiply: ['$items.quantity', '$items.priceAtPurchase'] } },
            },
          },
          { $sort: { sold: -1 } },
          { $limit: 5 },
          { $lookup: { from: 'products', localField: '_id', foreignField: '_id', as: 'product' } },
          { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
          { $project: { sold: 1, revenue: 1, name: '$product.name' } },
        ]),
        User.countDocuments({ role: 'customer' }),
        Product.countDocuments({ isActive: true, $expr: { $lte: ['$stock', { $ifNull: ['$lowStockThreshold', 5] }] } }),
        Order.find().sort({ createdAt: -1 }).limit(5).populate('user', 'name'),
        Order.countDocuments({ paymentStatus: 'pending', status: { $in: ['pending', 'paid'] }, paymentMethod: 'upi' }),
      ]);

    const byStatus = {};
    STATUSES.forEach((s) => (byStatus[s] = { count: 0, value: 0 }));
    statusAgg.forEach((s) => {
      if (byStatus[s._id]) byStatus[s._id] = { count: s.count, value: s.value || 0 };
    });
    const totalOrders = Object.values(byStatus).reduce((a, b) => a + b.count, 0);

    // Fill gaps so the chart axis is continuous
    const map = new Map(series.map((s) => [s._id, s]));
    const chart = [];
    const cursor = new Date(since);
    while (cursor <= now) {
      const key = keyFor(cursor, monthly);
      const hit = map.get(key);
      chart.push({ label: key, revenue: hit?.revenue || 0, orders: hit?.orders || 0 });
      if (monthly) cursor.setMonth(cursor.getMonth() + 1);
      else cursor.setDate(cursor.getDate() + 1);
    }

    const paid = revenueAgg[0];
    res.json({
      totalOrders,
      byStatus,
      revenue: paid?.revenue || 0,
      paidOrders: paid?.count || 0,
      avgOrderValue: paid ? Math.round(paid.revenue / paid.count) : 0,
      customers,
      lowStock,
      awaitingVerification,
      range,
      chart,
      topProducts,
      recentOrders,
    });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// ---------------- Inventory ----------------

const LOW = { $lte: ['$stock', { $ifNull: ['$lowStockThreshold', 5] }] };

// GET /api/admin/inventory?filter=all|low|out&search=&page=&limit=
const getInventory = async (req, res) => {
  try {
    const { filter = 'all', search } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 15, 1), 100);

    const q = {};
    if (filter === 'out') q.stock = 0;
    else if (filter === 'low') {
      q.stock = { $gt: 0 };
      q.$expr = LOW;
    }
    if (search && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      q.$or = [{ name: rx }, { category: rx }, { brand: rx }];
    }

    const [products, total, outCount, lowCount, totalProducts, value] = await Promise.all([
      Product.find(q)
        .select('name category stock lowStockThreshold images price discountPrice isActive')
        .sort({ stock: 1, name: 1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Product.countDocuments(q),
      Product.countDocuments({ stock: 0 }),
      Product.countDocuments({ stock: { $gt: 0 }, $expr: LOW }),
      Product.countDocuments(),
      Product.aggregate([
        { $group: { _id: null, v: { $sum: { $multiply: ['$stock', { $cond: [{ $gt: ['$discountPrice', 0] }, '$discountPrice', '$price'] }] } }, units: { $sum: '$stock' } } },
      ]),
    ]);

    res.json({
      products,
      total,
      page,
      pages: Math.ceil(total / limit) || 1,
      summary: { totalProducts, outOfStock: outCount, lowStock: lowCount, stockValue: value[0]?.v || 0, units: value[0]?.units || 0 },
    });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// PATCH /api/admin/inventory/:productId
// body: { mode: 'add' | 'remove' | 'set', quantity, reason, note, lowStockThreshold }
const updateInventory = async (req, res) => {
  try {
    const { mode, quantity, reason, note, lowStockThreshold } = req.body;
    const { productId } = req.params;

    const product = await Product.findById(productId);
    if (!product) return res.status(404).json({ msg: 'Product not found' });

    if (lowStockThreshold !== undefined) {
      const t = Number(lowStockThreshold);
      if (!Number.isInteger(t) || t < 0) return res.status(400).json({ msg: 'Low stock threshold must be a whole number, 0 or more' });
      product.lowStockThreshold = t;
      await product.save();
    }

    if (mode) {
      const qty = Number(quantity);
      if (!['add', 'remove', 'set'].includes(mode)) return res.status(400).json({ msg: 'Invalid mode' });
      if (!Number.isInteger(qty) || qty < 0 || (mode !== 'set' && qty === 0)) {
        return res.status(400).json({ msg: 'Quantity must be a whole number' });
      }

      const allowed = ['restock', 'adjustment', 'damaged', 'returned'];
      const meta = {
        reason: allowed.includes(reason) ? reason : mode === 'add' ? 'restock' : 'adjustment',
        note: note || '',
        by: req.user.id,
      };

      if (mode === 'set') {
        await setStock(productId, qty, meta);
      } else {
        const updated = await changeStock(productId, mode === 'add' ? qty : -qty, meta);
        if (!updated) return res.status(400).json({ msg: `Cannot remove ${qty}; only ${product.stock} in stock` });
      }
    }

    const fresh = await Product.findById(productId).select('name stock lowStockThreshold');
    res.json({ msg: 'Inventory updated', product: fresh });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// GET /api/admin/inventory/:productId/history
const getStockHistory = async (req, res) => {
  try {
    const history = await StockMovement.find({ product: req.params.productId })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('by', 'name');
    res.json({ history });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// ---------------- Products (admin listing) ----------------

// GET /api/admin/products?search=&category=&status=active|inactive&page=&limit=
const getAdminProducts = async (req, res) => {
  try {
    const { search, category, status } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 12, 1), 100);

    const q = {};
    if (search && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      q.$or = [{ name: rx }, { category: rx }, { brand: rx }, { description: rx }];
    }
    if (category) q.category = category;
    if (status === 'active') q.isActive = true;
    else if (status === 'inactive') q.isActive = false;

    const [products, total] = await Promise.all([
      Product.aggregate([
        { $match: q },
        { $addFields: { feedbackCount: { $size: { $ifNull: ['$feedbacks', []] } } } },
        { $sort: { createdAt: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        { $project: { feedbacks: 0 } },
      ]),
      Product.countDocuments(q),
    ]);

    res.json({ products, total, page, pages: Math.ceil(total / limit) || 1 });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// ---------------- Categories ----------------

// GET /api/admin/categories
const listCategories = async (req, res) => {
  try {
    const [categories, counts] = await Promise.all([
      Category.find().sort({ name: 1 }).lean(),
      Product.aggregate([{ $group: { _id: '$category', count: { $sum: 1 } } }]),
    ]);
    const map = Object.fromEntries(counts.map((c) => [c._id, c.count]));
    res.json({ categories: categories.map((c) => ({ ...c, productCount: map[c.name] || 0 })) });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// POST /api/admin/categories  { name }
const createCategory = async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ msg: 'Category name is required' });
    if (name.length > 50) return res.status(400).json({ msg: 'Category name is too long (max 50)' });

    const category = await Category.create({ name, slug: slugify(name, { lower: true }) });
    res.status(201).json({ msg: 'Category created', category });
  } catch (error) {
    if (error.code === 11000) return res.status(400).json({ msg: 'Category already exists' });
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// PATCH /api/admin/categories/:id  { name, isActive }
const updateCategory = async (req, res) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) return res.status(404).json({ msg: 'Category not found' });

    const oldName = category.name;
    const name = req.body.name !== undefined ? String(req.body.name).trim() : '';
    if (req.body.name !== undefined && (!name || name.length > 50)) {
      return res.status(400).json({ msg: 'Valid category name is required (max 50)' });
    }

    if (name) {
      category.name = name;
      category.slug = slugify(name, { lower: true });
    }
    if (req.body.isActive !== undefined) {
      category.isActive = req.body.isActive === true || req.body.isActive === 'true';
    }

    await category.save();

    // Keep existing products pointing at the new category name
    if (name && name !== oldName) {
      await Product.updateMany({ category: oldName }, { $set: { category: name } });
    }

    res.json({ msg: 'Category updated', category });
  } catch (error) {
    if (error.code === 11000) return res.status(400).json({ msg: 'Category already exists' });
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// DELETE /api/admin/categories/:id
const deleteCategory = async (req, res) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) return res.status(404).json({ msg: 'Category not found' });

    const used = await Product.countDocuments({ category: category.name });
    if (used > 0) {
      return res.status(400).json({ msg: `Cannot delete: ${used} product(s) use this category. Reassign them first.` });
    }

    await Category.findByIdAndDelete(req.params.id);
    res.json({ msg: 'Category deleted' });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// ---------------- Reviews (moderation) ----------------

// GET /api/admin/reviews?rating=&search=&page=&limit=
const getReviews = async (req, res) => {
  try {
    const { rating, search } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 10, 1), 100);

    const match = {};
    if (['1', '2', '3', '4', '5'].includes(rating)) match['feedbacks.rating'] = Number(rating);

    const rx = search && search.trim() ? new RegExp(escapeRegex(search.trim()), 'i') : null;
    if (rx) match.$or = [{ name: rx }, { 'feedbacks.comment': rx }];

    const base = [
      { $match: match },
      { $unwind: '$feedbacks' },
    ];
    if (rx) base.push({ $match: { $or: [{ name: rx }, { 'feedbacks.comment': rx }] } });

    const [rows, countAgg] = await Promise.all([
      Product.aggregate([
        ...base,
        { $sort: { 'feedbacks.createdAt': -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        { $lookup: { from: 'users', localField: 'feedbacks.user', foreignField: '_id', as: 'fbUser' } },
        { $unwind: { path: '$fbUser', preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 0,
            productId: '$_id',
            productName: '$name',
            feedbackId: '$feedbacks._id',
            rating: '$feedbacks.rating',
            comment: '$feedbacks.comment',
            img: '$feedbacks.img',
            createdAt: '$feedbacks.createdAt',
            user: { _id: '$fbUser._id', name: '$fbUser.name', email: '$fbUser.email' },
          },
        },
      ]),
      Product.aggregate([...base, { $count: 'total' }]),
    ]);

    const total = countAgg[0]?.total || 0;
    res.json({ reviews: rows, total, page, pages: Math.ceil(total / limit) || 1 });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

// DELETE /api/admin/reviews/:productId/:feedbackId
const deleteReview = async (req, res) => {
  try {
    const { productId, feedbackId } = req.params;
    const product = await Product.findById(productId);
    if (!product) return res.status(404).json({ msg: 'Product not found' });

    const before = product.feedbacks.length;
    product.feedbacks = product.feedbacks.filter((f) => String(f._id) !== feedbackId);
    if (product.feedbacks.length === before) return res.status(404).json({ msg: 'Review not found' });

    // Recalculate the average rating
    const avg = product.feedbacks.length
      ? product.feedbacks.reduce((a, f) => a + f.rating, 0) / product.feedbacks.length
      : 0;
    product.rating = Math.round(avg * 10) / 10;
    await product.save();

    res.json({ msg: 'Review deleted', rating: product.rating });
  } catch (error) {
    res.status(500).json({ msg: 'Server Error: ' + error.message });
  }
};

module.exports = {
  getStats, getAllOrders, getOrderById, updateOrderStatus, verifyPayment, updateOrderMeta, refundOrder,
  getInventory, updateInventory, getStockHistory,
  getAdminProducts,
  listCategories, createCategory, updateCategory, deleteCategory,
  getReviews, deleteReview,
};
