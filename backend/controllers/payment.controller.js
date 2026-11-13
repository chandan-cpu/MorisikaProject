const crypto = require('crypto');
const razorpay = require('../config/razorpay');
const Order = require('../models/Order.model');
const Payment = require('../models/Payment.model');
const WebhookEvent = require('../models/WebhookEvent.model');
const Cart = require('../models/Cart.model');
const { handleRefundWebhook, refundLatePayment } = require('../utils/refunds');

const safeEqualHex = (expectedHex, givenHex) => {
    if (typeof givenHex !== 'string' || !/^[0-9a-f]+$/i.test(givenHex)) return false;
    const a = Buffer.from(expectedHex, 'hex');
    const b = Buffer.from(givenHex, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const hmacHex = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

// Move payment + order to paid. Every write is a conditional update, so verify and
// webhook (or repeated calls of either) can run in any order and apply only once.
// Returns 'paid' | 'already_paid' | 'order_not_payable'
const applyPaymentCaptured = async (payment, razorpayPaymentId) => {
    await Payment.findOneAndUpdate(
        { _id: payment._id, status: { $in: ['created', 'failed'] } },
        { $set: { status: 'captured', razorpayPaymentId, capturedAt: new Date(), failureCode: null } }
    );

    const paidOrder = await Order.findOneAndUpdate(
        { _id: payment.order, status: 'pending', paymentStatus: 'pending' },
        {
            $set: { status: 'paid', paymentStatus: 'success', paidAt: new Date() },
            $push: { statusHistory: { status: 'paid', note: 'Razorpay payment received' } },
        },
        { new: true }
    );

    if (paidOrder) {
        // Stock was already reserved at checkout; only the cart needs clearing.
        await Cart.updateOne(
            { user: paidOrder.user },
            { $pull: { items: { product: { $in: paidOrder.items.map((i) => i.product) } } } }
        );
        return 'paid';
    }

    const order = await Order.findById(payment.order).select('status paymentStatus');
    if (order && order.paymentStatus === 'success') return 'already_paid';

    // Late payment: money arrived for an order that was cancelled/expired. Never leave it orphaned:
    // the Payment is already recorded as captured above; refund it in full (retried by the expiry job on failure).
    if (order && order.status === 'cancelled' && !['success', 'partially_refunded', 'refunded'].includes(order.paymentStatus)) {
        const outcome = await refundLatePayment(payment._id);
        return outcome === 'refunded' ? 'late_refunded' : 'late_refund_pending';
    }
    return 'order_not_payable';
};

// POST /api/payment/create-order  { orderId }
const createPaymentOrder = async (req, res) => {
    try {
        const { orderId } = req.body;
        if (typeof orderId !== 'string' || !orderId) {
            return res.status(400).json({ msg: 'orderId is required' });
        }

        const order = await Order.findOne({ orderId, user: req.user.id });
        if (!order) return res.status(404).json({ msg: 'Order not found' });
        if (order.paymentMethod !== 'razorpay') {
            return res.status(400).json({ msg: 'This order is not a Razorpay order' });
        }
        if (order.status !== 'pending' || order.paymentStatus !== 'pending') {
            return res.status(409).json({ msg: 'This order is not awaiting payment' });
        }
        if (order.paymentExpiresAt && order.paymentExpiresAt.getTime() < Date.now()) {
            return res.status(410).json({ msg: 'Payment window for this order has expired' });
        }

        const respond = (payment) => res.status(200).json({
            orderId: order.orderId,
            razorpayOrderId: payment.razorpayOrderId,
            amount: payment.amountPaise, // paise, as Razorpay Checkout expects
            currency: payment.currency,
            keyId: process.env.RAZORPAY_KEY_ID,
        });

        // Reuse the existing Razorpay order so repeated calls don't create duplicates
        const existing = await Payment.findOne({ order: order._id });
        if (existing) return respond(existing);

        const rzpOrder = await razorpay.orders.create({
            amount: order.amountPaise, // always the server-computed amount
            currency: 'INR',
            receipt: order.orderId,
            notes: { orderId: order.orderId },
        });

        let payment;
        try {
            payment = await Payment.create({
                order: order._id,
                user: order.user,
                orderId: order.orderId,
                razorpayOrderId: rzpOrder.id,
                amountPaise: order.amountPaise,
                currency: 'INR',
            });
        } catch (err) {
            if (err.code === 11000) {
                // Lost a race with a concurrent create-order call
                const raced = await Payment.findOne({ order: order._id });
                if (raced) return respond(raced);
            }
            throw err;
        }

        console.log(`Payment order created: ${order.orderId} ${payment.razorpayOrderId}`);
        return respond(payment);
    } catch (error) {
        console.error('create-order failed:', error.message);
        return res.status(502).json({ msg: 'Could not start payment. Please try again.' });
    }
};

// POST /api/payment/verify  { razorpay_order_id, razorpay_payment_id, razorpay_signature }
const verifyPayment = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
        if ([razorpay_order_id, razorpay_payment_id, razorpay_signature].some((v) => typeof v !== 'string' || !v)) {
            return res.status(400).json({ msg: 'Missing payment details' });
        }

        const payment = await Payment.findOne({ razorpayOrderId: razorpay_order_id, user: req.user.id });
        if (!payment) return res.status(404).json({ msg: 'Payment not found' });

        const expected = hmacHex(process.env.RAZORPAY_KEY_SECRET, `${razorpay_order_id}|${razorpay_payment_id}`);
        if (!safeEqualHex(expected, razorpay_signature)) {
            console.warn(`Invalid payment signature for ${payment.orderId}`);
            return res.status(400).json({ msg: 'Invalid payment signature' });
        }

        const result = await applyPaymentCaptured(payment, razorpay_payment_id);
        console.log(`Payment verify: ${payment.orderId} ${razorpay_payment_id} -> ${result}`);

        if (result === 'late_refunded' || result === 'late_refund_pending') {
            return res.status(409).json({
                msg: 'This order had already expired or been cancelled. Your payment will be refunded to your original payment method.',
                status: result,
            });
        }
        if (result === 'order_not_payable') {
            return res.status(409).json({ msg: 'Order can no longer be paid', status: result });
        }
        return res.status(200).json({ msg: 'Payment verified', orderId: payment.orderId, status: result });
    } catch (error) {
        console.error('verify failed:', error.message);
        return res.status(500).json({ msg: 'Could not verify payment' });
    }
};

// GET /api/payment/status/:orderId
const getPaymentStatus = async (req, res) => {
    try {
        const order = await Order.findOne({ orderId: req.params.orderId, user: req.user.id })
            .select('orderId status paymentStatus paymentMethod amountPaise paymentExpiresAt paidAt');
        if (!order) return res.status(404).json({ msg: 'Order not found' });
        const payment = await Payment.findOne({ order: order._id }).select('status');

        return res.status(200).json({
            orderId: order.orderId,
            status: order.status,
            paymentStatus: order.paymentStatus,
            paymentMethod: order.paymentMethod,
            amountPaise: order.amountPaise,
            paymentExpiresAt: order.paymentExpiresAt,
            paidAt: order.paidAt,
            razorpayStatus: payment ? payment.status : null,
        });
    } catch (error) {
        console.error('status failed:', error.message);
        return res.status(500).json({ msg: 'Server Error' });
    }
};

const processWebhookEvent = async (event) => {
    if (event.event === 'refund.processed' || event.event === 'refund.failed') {
        await handleRefundWebhook(event);
        return;
    }

    const paymentEntity = event.payload?.payment?.entity;
    const orderEntity = event.payload?.order?.entity;
    const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id;
    const razorpayPaymentId = paymentEntity?.id;
    if (!razorpayOrderId) return;

    const payment = await Payment.findOne({ razorpayOrderId });
    if (!payment) {
        console.warn(`Webhook ${event.event}: no payment for ${razorpayOrderId}`);
        return;
    }

    if (event.event === 'payment.captured' || event.event === 'order.paid') {
        if (!razorpayPaymentId) return;
        if (paymentEntity.amount !== payment.amountPaise || paymentEntity.currency !== payment.currency) {
            console.error(`Webhook ${event.event}: amount mismatch for ${payment.orderId}`);
            return;
        }
        const result = await applyPaymentCaptured(payment, razorpayPaymentId);
        console.log(`Webhook ${event.event}: ${payment.orderId} ${razorpayPaymentId} -> ${result}`);
    } else if (event.event === 'payment.failed') {
        // Only an unpaid attempt can fail; order stays pending so the customer can retry
        await Payment.findOneAndUpdate(
            { _id: payment._id, status: 'created' },
            { $set: { status: 'failed', failureCode: paymentEntity?.error_code || null } }
        );
        console.log(`Webhook payment.failed: ${payment.orderId} ${razorpayPaymentId || ''}`);
    }
};

// POST /api/payment/webhook  (mounted with express.raw in server.js, before express.json)
const handleWebhook = async (req, res) => {
    const signature = req.get('x-razorpay-signature');
    const rawBody = req.body;
    if (!signature || !Buffer.isBuffer(rawBody)) {
        return res.status(400).json({ msg: 'Invalid webhook request' });
    }

    const expected = hmacHex(process.env.RAZORPAY_WEBHOOK_SECRET, rawBody);
    if (!safeEqualHex(expected, signature)) {
        console.warn('Webhook rejected: invalid signature');
        return res.status(400).json({ msg: 'Invalid signature' });
    }

    let event;
    try {
        event = JSON.parse(rawBody.toString('utf8'));
    } catch {
        return res.status(400).json({ msg: 'Invalid payload' });
    }

    const eventId = req.get('x-razorpay-event-id');
    if (!eventId || typeof event.event !== 'string') {
        return res.status(400).json({ msg: 'Missing event id' });
    }

    try {
        await WebhookEvent.create({ eventId, event: event.event });
    } catch (err) {
        if (err.code === 11000) return res.status(200).json({ msg: 'Duplicate event ignored' });
        console.error('Webhook store failed:', err.message);
        return res.status(500).json({ msg: 'Server Error' });
    }

    try {
        await processWebhookEvent(event);
        return res.status(200).json({ msg: 'ok' });
    } catch (err) {
        // Un-record the event so the Razorpay retry is processed instead of dropped
        await WebhookEvent.deleteOne({ eventId }).catch(() => {});
        console.error(`Webhook ${event.event} (${eventId}) failed:`, err.message);
        return res.status(500).json({ msg: 'Server Error' });
    }
};

module.exports = { createPaymentOrder, verifyPayment, getPaymentStatus, handleWebhook };
