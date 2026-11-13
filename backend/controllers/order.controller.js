const Cart = require('../models/Cart.model')
const Order = require('../models/Order.model')
const Product = require('../models/Product.Model');
const { reserveStock, restoreStock } = require('../utils/inventory');
const { computeCartPricing } = require('../utils/pricing');
const Payment = require('../models/Payment.model');
const { cancelRazorpayOrder, cancelUnpaidRazorpayOrder } = require('../utils/razorpayOrders');

const PAYMENT_METHODS = ['upi', 'cod', 'whatsapp', 'razorpay'];
// How long a Razorpay order stays payable (enforced at create-order; the expiry job cancels it afterwards)
const RAZORPAY_PAYMENT_WINDOW_MS = 30 * 60 * 1000;

const buildUpiLink = ({ upiId, amount, orderId }) => {
    const params = new URLSearchParams({
        pa: upiId,
        pn: 'Moriskia Store',
        am: Number(amount).toFixed(2),
        cu: 'INR',
        tn: `Order payment ${orderId}`,
        tr: orderId,
    });

    return `upi://pay?${params.toString()}`;
};

const validateShippingAddress = (shippingAddress = {}) => {
    const requiredFields = ['fullName', 'phone', 'addressLine1', 'city', 'state', 'pincode'];
    const missingField = requiredFields.find((field) => !shippingAddress[field]);
    return !missingField;
};

const initialCheackout = async (req, res) => {
    try {
        const userId = req.user.id;
        // console.log("Initiating checkout for user:", userId);

        const { buyNowProduct, isDirectBuy } = req.body;
        // console.log("Buy Now Product:", buyNowProduct, "Is Direct Buy:", isDirectBuy);

        try {
            let checkoutItems = [];
            let totalAmount = 0;

            if (isDirectBuy) {
                const product = await Product.findById(buyNowProduct.productId);
                console.log("Fetched product for Buy Now:", product);
                if (!product) {
                    return res.status(404).json({ msg: 'Product not found' })
                }

                checkoutItems.push({
                    productId: buyNowProduct.productId,
                    quantity: buyNowProduct.quantity || 1,
                    priceAtPurchase: product.discountPrice || product.price
                });
                totalAmount = (product.discountPrice || product.price) * (buyNowProduct.quantity || 1);
            } else {
                // Logic for Cart Checkout
                const cart = await Cart.findOne({ user: userId }).populate('items.product');
                if (!cart || cart.items.length === 0) {
                    return res.status(400).json({ msg: 'Cart is empty' })
                }

                checkoutItems = cart.items.map(item => ({
                    productId: item.product._id,
                    quantity: item.quantity,
                    priceAtPurchase: item.priceAtAddition
                }))

                totalAmount = cart.items.reduce((sum, item) => {
                    return sum + (item.priceAtAddition * item.quantity);
                }, 0);

            }

            return res.status(200).json({
                msg: "Checkout initiated successfully",
                checkoutItems,
                totalAmount
            })


            //create 
        } catch (error) {
            return res.status(500).json({ msg: 'Server Error:' + error.message });
        }
    } catch (error) {
        return res.status(500).json({ msg: 'Server Error:' + error.message });
    }
}

// Cancel this user's other unpaid, unexpired Razorpay orders so a re-click on "Pay Online" does not hold
// stock twice. Each cancel is a conditional update (see cancelUnpaidRazorpayOrder), so it cannot race with
// verify/webhook/expiry. An order whose payment has already moved past 'created'/'failed' is never cancelled:
// it is returned as `blocked` instead. `olderThan` limits the sweep to orders created before that date.
const releaseStaleRazorpayOrders = async (userId, { olderThan } = {}) => {
    const filter = {
        user: userId, paymentMethod: 'razorpay', status: 'pending', paymentStatus: 'pending',
        paymentExpiresAt: { $gt: new Date() },
    };
    if (olderThan) filter.createdAt = { $lt: olderThan };
    const stale = await Order.find(filter);

    for (const old of stale) {
        const inFlight = await Payment.exists({ order: old._id, status: { $nin: ['created', 'failed'] } });
        if (inFlight) return { blocked: old };
        await cancelUnpaidRazorpayOrder(old._id, { note: 'Replaced by a new checkout' });
        // false = it was paid/cancelled/expired meanwhile; either way it no longer holds a pending slot
    }
    return { blocked: null };
};

const createOrderWithAddress = async (rq, res) => {
    try {
        const userId = rq.user.id;
        const { shippingAddress, paymentMethod = 'upi', upiId } = rq.body;
        const merchantWhatsAppNumber = (process.env.MERCHANT_WHATSAPP_NUMBER || process.env.DEFAULT_WHATSAPP_NUMBER || '7637839831').replace(/\D/g, '');

        if (!PAYMENT_METHODS.includes(paymentMethod)) {
            return res.status(400).json({ msg: 'Invalid payment method' });
        }

        if (!validateShippingAddress(shippingAddress)) {
            return res.status(400).json({ error: "Invalid address" });
        }

        const cart = await Cart.findOne({ user: userId }).populate('items.product');
        if (!cart || cart.items.length === 0) {
            return res.status(400).json({ msg: 'Cart is empty' });
        }

        // Live DB prices (incl. discountPrice) + shipping; rejects inactive products
        const pricing = computeCartPricing(cart.items);
        if (!pricing.ok) {
            return res.status(pricing.status).json({ msg: pricing.msg });
        }
        const orderItems = pricing.items;
        const { subtotalPaise, shippingPaise, amountPaise } = pricing;
        const totalAmount = amountPaise / 100;

        const orderId = `ORD-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
        const selectedUpiId = upiId || process.env.MERCHANT_UPI_ID || process.env.DEFAULT_UPI_ID || '7099414274@ptaxis';

        if (paymentMethod === 'upi' && !selectedUpiId) {
            return res.status(400).json({ msg: 'Merchant UPI ID is not configured on server' });
        }

        const upiLink = paymentMethod === 'upi'
            ? buildUpiLink({ upiId: selectedUpiId, amount: totalAmount, orderId })
            : null;

        // Razorpay: drop earlier unpaid attempts first (restores their stock) so stock is not held twice
        if (paymentMethod === 'razorpay') {
            const { blocked } = await releaseStaleRazorpayOrders(userId);
            if (blocked) {
                return res.status(409).json({
                    msg: `Order ${blocked.orderId} has a payment in progress. Please check its status before paying again.`,
                    code: 'payment_in_progress',
                    orderId: blocked.orderId,
                });
            }
        }

        // Take stock first (all-or-nothing)
        const reservation = await reserveStock(orderItems, orderId);
        if (!reservation.ok) {
            return res.status(409).json({
                msg: reservation.available > 0
                    ? `Only ${reservation.available} left of "${reservation.name}". Please reduce the quantity.`
                    : `"${reservation.name || 'An item'}" is out of stock. Please remove it from your cart.`,
            });
        }

        let order;
        try {
            order = await Order.create({
                user: userId,
                orderId,
                items: orderItems,
                totalAmount,
                subtotalPaise,
                shippingPaise,
                amountPaise,
                paymentExpiresAt: paymentMethod === 'razorpay' ? new Date(Date.now() + RAZORPAY_PAYMENT_WINDOW_MS) : undefined,
                shippingAddress,
                paymentMethod,
                upiId: paymentMethod === 'upi' ? selectedUpiId : null,
                upiLink,
                paymentStatus: 'pending',
                status: 'pending',
                orderType: 'Cart',
                stockDeducted: true,
            });
        } catch (err) {
            await restoreStock(orderItems, orderId, 'Order creation failed');
            throw err;
        }

        // Two simultaneous checkouts: the newest order wins, older unpaid ones are released
        if (paymentMethod === 'razorpay') {
            await releaseStaleRazorpayOrders(userId, { olderThan: order.createdAt });
        }

        // Razorpay: the cart is cleared only once payment succeeds (see payment.controller).
        if (paymentMethod !== 'razorpay') {
            await Cart.findOneAndUpdate(
                { user: userId },
                { $set: { items: [] } },
                { new: true }
            );
        }

        return res.status(201).json({
            msg: 'Order created successfully',
            orderId: order.orderId,
            totalAmount: order.totalAmount,
            amountPaise: order.amountPaise,
            paymentMethod: order.paymentMethod,
            paymentExpiresAt: order.paymentExpiresAt,
            upiLink: order.upiLink,
            merchantWhatsAppNumber,
        });




    } catch (error) {
        return res.status(500).json({ msg: 'Server Error:' + error.message });

    }
}

const getOrderTrackingDetails = async (req, res) => {
    try {
        const userId = req.user.id;
        const { orderId } = req.params;

        const order = await Order.findOne({ user: userId, orderId })
            .populate('items.product', 'name images');

        if (!order) {
            return res.status(404).json({ msg: 'Order not found' });
        }

        return res.status(200).json({
            msg: 'Order fetched successfully',
            order,
        });
    } catch (error) {
        return res.status(500).json({ msg: 'Server Error:' + error.message });
    }
}

const getUserOrders = async (req, res) => {
    try {
        const userId = req.user.id;

        const orders = await Order.find({ user: userId })
            .populate('items.product', 'name images')
            .sort({ createdAt: -1 });

        return res.status(200).json({
            msg: 'Orders fetched successfully',
            orders,
        });
    } catch (error) {
        return res.status(500).json({ msg: 'Server Error:' + error.message });
    }
}

const cancelOrderByUser = async (req, res) => {
    try {
        const userId = req.user.id;
        const { orderId } = req.params;

        const order = await Order.findOne({ user: userId, orderId });
        if (!order) {
            return res.status(404).json({ msg: 'Order not found' });
        }

        const nonCancellableStatuses = ['shipped', 'delivered', 'cancelled'];
        if (nonCancellableStatuses.includes(order.status)) {
            return res.status(400).json({ msg: `Order cannot be cancelled when status is ${order.status}` });
        }

        // Razorpay: unpaid orders are cancelled atomically; paid orders are refunded in full first
        if (order.paymentMethod === 'razorpay') {
            const result = await cancelRazorpayOrder(order._id, { note: 'Cancelled by customer' });
            if (!result.ok) return res.status(result.http).json({ msg: result.msg, code: result.code });
            return res.status(200).json({ msg: 'Order cancelled successfully', order: result.order });
        }

        order.status = 'cancelled';
        if (order.paymentStatus === 'pending') {
            order.paymentStatus = 'failed';
        }

        // Return the held stock (once)
        if (order.stockDeducted) {
            order.stockDeducted = false;
            await restoreStock(order.items, order.orderId, 'Cancelled by customer');
        }

        await order.save();

        return res.status(200).json({
            msg: 'Order cancelled successfully',
            order,
        });
    } catch (error) {
        return res.status(500).json({ msg: 'Server Error:' + error.message });
    }
}


module.exports = { initialCheackout, createOrderWithAddress, getOrderTrackingDetails, getUserOrders, cancelOrderByUser };