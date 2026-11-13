const mongoose = require('mongoose');
const razorpay = require('../config/razorpay');
const Order = require('../models/Order.model');
const Payment = require('../models/Payment.model');

const REFUNDABLE_STATUSES = ['captured', 'partially_refunded'];
const MAX_LATE_REFUND_ATTEMPTS = 5;

const refundable = (payment) => payment.amountPaise - (payment.refundedPaise || 0);

// Bring Payment.status and Order.paymentStatus in line with Payment.refundedPaise.
// Idempotent: safe to call any number of times, in any order.
const syncRefundState = async (paymentId) => {
    const payment = await Payment.findById(paymentId);
    if (!payment || !['captured', 'partially_refunded', 'refunded'].includes(payment.status)) return;

    const refunded = payment.refundedPaise || 0;
    const paymentStatus = refunded <= 0 ? 'captured' : refunded >= payment.amountPaise ? 'refunded' : 'partially_refunded';
    await Payment.updateOne({ _id: payment._id }, { $set: { status: paymentStatus } });

    if (refunded > 0) {
        // 'failed' is included: a cancelled/expired order that received a late payment is marked failed
        await Order.updateOne(
            { _id: payment.order, paymentStatus: { $in: ['success', 'partially_refunded', 'refunded', 'failed'] } },
            { $set: { paymentStatus: paymentStatus === 'refunded' ? 'refunded' : 'partially_refunded' } }
        );
    } else {
        // Every refund failed/was released: the money is still held
        await Order.updateOne(
            { _id: payment.order, paymentStatus: { $in: ['partially_refunded', 'refunded'] } },
            { $set: { paymentStatus: 'success' } }
        );
    }
};

// Issue a refund of `amountPaise` for a captured payment.
// opts: { reason, source, requestedBy }
// Returns { ok: true, refund, payment } or { ok: false, code, http, msg, [refundablePaise] }
// Codes: invalid_amount, payment_not_found, not_refundable, exceeds_refundable,
//        razorpay_rejected, razorpay_unavailable
const refundPayment = async (paymentId, amountPaise, opts = {}) => {
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
        return { ok: false, code: 'invalid_amount', http: 400, msg: 'Refund amount must be a positive whole number of paise' };
    }

    const refundKey = new mongoose.Types.ObjectId();
    const entry = {
        _id: refundKey,
        amountPaise,
        status: 'pending',
        reason: String(opts.reason || '').slice(0, 200),
        source: opts.source || 'admin',
    };
    if (opts.requestedBy) entry.requestedBy = opts.requestedBy;

    // Reserve the amount first (conditional update); only then talk to Razorpay.
    const reserved = await Payment.findOneAndUpdate(
        {
            _id: paymentId,
            razorpayPaymentId: { $ne: null },
            status: { $in: REFUNDABLE_STATUSES },
            $expr: { $lte: [{ $add: [{ $ifNull: ['$refundedPaise', 0] }, amountPaise] }, '$amountPaise'] },
        },
        { $inc: { refundedPaise: amountPaise }, $push: { refunds: entry } },
        { new: true }
    );

    if (!reserved) {
        const current = await Payment.findById(paymentId);
        if (!current) return { ok: false, code: 'payment_not_found', http: 404, msg: 'Payment not found' };
        if (!REFUNDABLE_STATUSES.includes(current.status) || !current.razorpayPaymentId) {
            return { ok: false, code: 'not_refundable', http: 409, msg: `Payment is ${current.status} and cannot be refunded` };
        }
        return {
            ok: false, code: 'exceeds_refundable', http: 400,
            msg: 'Refund amount exceeds the refundable balance', refundablePaise: refundable(current),
        };
    }
    await syncRefundState(reserved._id);

    let response;
    try {
        response = await razorpay.payments.refund(reserved.razorpayPaymentId, {
            amount: amountPaise,
            speed: 'normal',
            receipt: `rfd_${refundKey}`,
            notes: { refundKey: String(refundKey), orderId: reserved.orderId },
        });
    } catch (err) {
        const statusCode = err && err.statusCode;
        console.error(`Refund failed: ${reserved.orderId} ${amountPaise} paise (${statusCode || 'no status'} ${err?.error?.code || err?.message || ''}) paymentId=${reserved.razorpayPaymentId} field=${err?.error?.field || '-'} desc=${err?.error?.description || '-'}`);
        if (statusCode >= 400 && statusCode < 500) {
            // Razorpay rejected it: release the reserved amount
            await releaseRefund(reserved._id, { _id: refundKey }, amountPaise);
            return {
                ok: false, code: 'razorpay_rejected', http: 502,
                msg: err?.error?.description || 'Razorpay rejected the refund',
            };
        }
        // Outcome unknown (network/5xx): keep the amount reserved as pending. If Razorpay did create
        // the refund, the refund.processed/refund.failed webhook reconciles it through notes.refundKey.
        return {
            ok: false, code: 'razorpay_unavailable', http: 502,
            msg: 'Could not reach Razorpay. The refund is marked pending and will be reconciled by webhook; do not retry blindly.',
        };
    }

    await Payment.updateOne(
        { _id: reserved._id, 'refunds._id': refundKey },
        { $set: { 'refunds.$.razorpayRefundId': response.id } }
    );
    if (response.status === 'processed') {
        await Payment.updateOne(
            { _id: reserved._id, refunds: { $elemMatch: { _id: refundKey, status: 'pending' } } },
            { $set: { 'refunds.$.status': 'processed' } }
        );
    } else if (response.status === 'failed') {
        await releaseRefund(reserved._id, { _id: refundKey }, amountPaise);
        return { ok: false, code: 'razorpay_rejected', http: 502, msg: 'Razorpay could not process the refund' };
    }

    console.log(`Refund issued: ${reserved.orderId} ${response.id} ${amountPaise} paise (${response.status})`);
    const payment = await Payment.findById(reserved._id);
    return { ok: true, refund: payment.refunds.id(refundKey), payment };
};

// pending -> failed for one refund entry, giving its amount back. Applies once.
// match: { _id } or { razorpayRefundId }
const releaseRefund = async (paymentId, match, amountPaise) => {
    const res = await Payment.updateOne(
        { _id: paymentId, refunds: { $elemMatch: { ...match, status: 'pending' } } },
        { $set: { 'refunds.$.status': 'failed' }, $inc: { refundedPaise: -amountPaise } }
    );
    if (res.modifiedCount > 0) await syncRefundState(paymentId);
    return res.modifiedCount > 0;
};

// refund.processed / refund.failed webhook. Idempotent: every change is a conditional update.
const handleRefundWebhook = async (event) => {
    const refund = event.payload?.refund?.entity;
    if (!refund || !refund.id || !refund.payment_id) return;

    const payment = await Payment.findOne({ razorpayPaymentId: refund.payment_id });
    if (!payment) {
        console.warn(`Webhook ${event.event}: no payment for refund ${refund.id}`);
        return;
    }

    const key = refund.notes && typeof refund.notes === 'object' ? refund.notes.refundKey : null;
    const keyId = key && mongoose.isValidObjectId(key) ? new mongoose.Types.ObjectId(key) : null;
    const matches = [{ razorpayRefundId: refund.id }];
    if (keyId) matches.push({ _id: keyId });

    if (event.event === 'refund.processed') {
        for (const match of matches) {
            const res = await Payment.updateOne(
                { _id: payment._id, refunds: { $elemMatch: { ...match, status: 'pending' } } },
                { $set: { 'refunds.$.status': 'processed', 'refunds.$.razorpayRefundId': refund.id } }
            );
            if (res.modifiedCount > 0) {
                console.log(`Webhook refund.processed: ${payment.orderId} ${refund.id}`);
                return;
            }
        }
        // Not one of ours (e.g. made from the Razorpay dashboard): record it once
        if (keyId || !Number.isInteger(refund.amount) || refund.amount <= 0) return;
        const res = await Payment.updateOne(
            {
                _id: payment._id,
                'refunds.razorpayRefundId': { $ne: refund.id },
                status: { $in: ['captured', 'partially_refunded', 'refunded'] },
                $expr: { $lte: [{ $add: [{ $ifNull: ['$refundedPaise', 0] }, refund.amount] }, '$amountPaise'] },
            },
            {
                $inc: { refundedPaise: refund.amount },
                $push: { refunds: { razorpayRefundId: refund.id, amountPaise: refund.amount, status: 'processed', source: 'dashboard', reason: 'Created outside the app' } },
            }
        );
        if (res.modifiedCount > 0) {
            await syncRefundState(payment._id);
            console.log(`Webhook refund.processed: recorded external refund ${refund.id} for ${payment.orderId}`);
        }
    } else if (event.event === 'refund.failed') {
        for (const match of matches) {
            const entry = payment.refunds.find((r) => r.status === 'pending' &&
                ((match.razorpayRefundId && r.razorpayRefundId === match.razorpayRefundId) || (match._id && r._id.equals(match._id))));
            if (!entry) continue;
            if (await releaseRefund(payment._id, { _id: entry._id }, entry.amountPaise)) {
                await Payment.updateOne({ _id: payment._id }, { $set: { needsAdminReview: true } });
                console.warn(`Webhook refund.failed: ${payment.orderId} ${refund.id} (flagged for admin review)`);
            }
            return;
        }
    }
};

// A payment was captured for an order that is cancelled/expired: send the money back.
// Safe to call repeatedly; does nothing unless the payment is captured and untouched by refunds.
// Returns 'refunded' | 'skipped' | 'failed'
const refundLatePayment = async (paymentId) => {
    const flagged = await Payment.findOneAndUpdate(
        {
            _id: paymentId,
            status: 'captured',
            razorpayPaymentId: { $ne: null },
            refundedPaise: { $lte: 0 },
            lateRefundAttempts: { $lt: MAX_LATE_REFUND_ATTEMPTS },
        },
        { $set: { lateCapture: true } },
        { new: true }
    );
    if (!flagged) return 'skipped';

    console.warn(`Late payment for ${flagged.orderId}: refunding ${flagged.amountPaise} paise`);
    const result = await refundPayment(flagged._id, flagged.amountPaise, { source: 'late_payment', reason: 'Payment received after order was cancelled or expired' });
    if (result.ok) return 'refunded';

    if (result.code === 'razorpay_unavailable') {
        // Refund may exist at Razorpay (reserved as pending); webhook will settle it
        await Payment.updateOne({ _id: flagged._id }, { $set: { needsAdminReview: true } });
        return 'failed';
    }
    const attempts = await Payment.findOneAndUpdate(
        { _id: flagged._id },
        { $inc: { lateRefundAttempts: 1 }, $set: { needsAdminReview: true } },
        { new: true }
    );
    console.error(`Late refund failed for ${flagged.orderId} (attempt ${attempts?.lateRefundAttempts}): ${result.code}`);
    return 'failed';
};

// Cron helper: retry late refunds that failed earlier
const retryLateRefunds = async () => {
    const stuck = await Payment.find({
        lateCapture: true,
        status: 'captured',
        refundedPaise: { $lte: 0 },
        lateRefundAttempts: { $lt: MAX_LATE_REFUND_ATTEMPTS },
    }).select('_id').limit(20);
    for (const p of stuck) await refundLatePayment(p._id);
    return stuck.length;
};

module.exports = { refundPayment, syncRefundState, handleRefundWebhook, refundLatePayment, retryLateRefunds, refundable };
