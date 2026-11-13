const Product = require('../models/Product.Model');
const StockMovement = require('../models/StockMovement.model');

const log = (product, change, after, meta) =>
  StockMovement.create({
    product,
    change,
    before: after - change,
    after,
    reason: meta.reason,
    orderId: meta.orderId,
    note: meta.note || '',
    by: meta.by,
  }).catch((e) => console.error('Stock log failed:', e.message));

// Atomically change stock by `delta` (negative = take stock).
// Returns the updated product, or null if there was not enough stock / no such product.
const changeStock = async (productId, delta, meta) => {
  const filter = { _id: productId };
  if (delta < 0) filter.stock = { $gte: -delta }; // never go below zero
  const updated = await Product.findOneAndUpdate(filter, { $inc: { stock: delta } }, { new: true });
  if (updated) await log(productId, delta, updated.stock, meta);
  return updated;
};

// Set stock to an exact number (admin correction)
const setStock = async (productId, newStock, meta) => {
  const before = await Product.findOneAndUpdate({ _id: productId }, { $set: { stock: newStock } }, { new: false });
  if (!before) return null;
  const change = newStock - before.stock;
  if (change !== 0) await log(productId, change, newStock, meta);
  return { ...before.toObject(), stock: newStock };
};

// Take stock for every item of an order. All-or-nothing: rolls back on failure.
// items: [{ product: ObjectId, quantity }]
// Returns { ok: true } or { ok: false, productId, available, name }
const reserveStock = async (items, orderId) => {
  const done = [];
  for (const it of items) {
    const updated = await changeStock(it.product, -it.quantity, { reason: 'order', orderId });
    if (!updated) {
      for (const d of done) {
        await changeStock(d.product, d.quantity, { reason: 'order_cancelled', orderId, note: 'Rolled back failed checkout' });
      }
      const p = await Product.findById(it.product).select('name stock');
      return { ok: false, productId: it.product, name: p?.name, available: p?.stock ?? 0 };
    }
    done.push(it);
  }
  return { ok: true };
};

const restoreStock = async (items, orderId, note = 'Order cancelled') => {
  for (const it of items) {
    await changeStock(it.product, it.quantity, { reason: 'order_cancelled', orderId, note });
  }
};

module.exports = { changeStock, setStock, reserveStock, restoreStock };
