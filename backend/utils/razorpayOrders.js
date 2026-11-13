const Order = require('../models/Order.model');
const Payment = require('../models/Payment.model');
const { restoreStock } = require('./inventory');
const { refundPayment, refundable } = require('./refunds');

const PAID_PAYMENT_STATUSES = ['success', 'partially_refunded', 'refunded'];

// Cancel a Razorpay order that is still unpaid. One conditional update flips the order and claims
// the stock restore, so it cannot race with verify/webhook (which need status pending + paymentStatus pending)
// or with another cancel. Returns true if this call cancelled it.
const cancelUnpaidRazorpayOrder = async (orderMongoId, { note, changedBy, onlyExpiredBefore } = {}) => {
    const filter = { _id: orderMongoId, paymentMethod: 'razorpay', status: 'pending', paymentStatus: 'pending' };
    if (onlyExpiredBefore) filter.paymentExpiresAt = { $lt: onlyExpiredBefore };

    const entry = { status: 'cancelled', note: note || '' };
    if (changedBy) entry.changedBy = changedBy;

    const before = await Order.findOneAndUpdate(
        filter,
        { $set: { status: 'cancelled', paymentStatus: 'failed', stockDeducted: false }, $push: { statusHistory: entry } },
        { new: false }
    );
    if (!before) return false;

    if (before.stockDeducted) await restoreStock(before.items, before.orderId, note || 'Order cancelled');

    // Mark the Razorpay attempt dead. A payment that still lands later is caught as a late payment.
    await Payment.updateOne(
        { order: before._id, status: { $in: ['created', 'failed'] } },
        { $set: { status: 'failed', failureCode: onlyExpiredBefore ? 'expired' : 'cancelled' } }
    );
    return true;
};

// Cancel a Razorpay order for a customer or admin.
//  - unpaid: cancelled and stock restored
//  - paid: the remaining balance is refunded FIRST; the order is cancelled only if the refund was accepted
// Returns { ok: true, order } or { ok: false, http, msg, code }
const cancelRazorpayOrder = async (orderMongoId, { note, changedBy } = {}) => {
    if (await cancelUnpaidRazorpayOrder(orderMongoId, { note, changedBy })) {
        return { ok: true, order: await Order.findById(orderMongoId) };
    }

    // Not (or no longer) unpaid. Re-read: a payment may have landed meanwhile.
    const order = await Order.findById(orderMongoId);
    if (!order) return { ok: false, http: 404, code: 'order_not_found', msg: 'Order not found' };
    if (order.status === 'cancelled') return { ok: false, http: 400, code: 'already_cancelled', msg: 'Order is already cancelled' };
    if (order.status === 'delivered') return { ok: false, http: 400, code: 'delivered', msg: 'A delivered order cannot be cancelled' };
    if (!PAID_PAYMENT_STATUSES.includes(order.paymentStatus)) {
        return { ok: false, http: 409, code: 'not_cancellable', msg: 'Order cannot be cancelled in its current state' };
    }

    const payment = await Payment.findOne({ order: order._id });
    if (!payment) return { ok: false, http: 409, code: 'payment_missing', msg: 'No payment record found for this paid order' };

    const remaining = refundable(payment);
    if (remaining > 0) {
        const result = await refundPayment(payment._id, remaining, {
            source: 'cancel', reason: note || 'Order cancelled', requestedBy: changedBy,
        });
        if (!result.ok) {
            return { ok: false, http: result.http, code: result.code, msg: `Refund failed, order not cancelled: ${result.msg}` };
        }
    }

    const entry = { status: 'cancelled', note: note || '' };
    if (changedBy) entry.changedBy = changedBy;
    const before = await Order.findOneAndUpdate(
        { _id: order._id, status: { $in: ['pending', 'paid', 'shipped'] } },
        { $set: { status: 'cancelled', stockDeducted: false }, $push: { statusHistory: entry } },
        { new: false }
    );
    if (before && before.stockDeducted) await restoreStock(before.items, before.orderId, note || 'Order cancelled');

    return { ok: true, order: await Order.findById(order._id) };
};

module.exports = { cancelUnpaidRazorpayOrder, cancelRazorpayOrder };
