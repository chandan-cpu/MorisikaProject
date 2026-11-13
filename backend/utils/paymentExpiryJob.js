const Order = require('../models/Order.model');
const { cancelUnpaidRazorpayOrder } = require('./razorpayOrders');
const { retryLateRefunds } = require('./refunds');

const intFromEnv = (name, fallback, min) => {
    const n = parseInt(process.env[name], 10);
    return Number.isFinite(n) && n >= min ? n : fallback;
};

const BATCH_SIZE = 100;
let running = false;

// Cancel Razorpay orders that are still unpaid after paymentExpiresAt (+ grace), restore their stock,
// and retry any late-payment refunds that failed earlier.
const runOnce = async () => {
    if (running) return; // never overlap with a previous run
    running = true;
    try {
        const graceMs = intFromEnv('PAYMENT_EXPIRY_GRACE_MINUTES', 5, 0) * 60 * 1000;
        const cutoff = new Date(Date.now() - graceMs);

        const expired = await Order.find({
            paymentMethod: 'razorpay',
            status: 'pending',
            paymentStatus: 'pending',
            paymentExpiresAt: { $lt: cutoff },
        }).select('_id orderId').limit(BATCH_SIZE);

        let cancelled = 0;
        for (const o of expired) {
            try {
                // Conditional: skipped automatically if the order got paid/cancelled in the meantime
                if (await cancelUnpaidRazorpayOrder(o._id, { note: 'Payment window expired', onlyExpiredBefore: cutoff })) {
                    cancelled += 1;
                    console.log(`Expired unpaid order cancelled: ${o.orderId}`);
                }
            } catch (err) {
                console.error(`Expiry failed for ${o.orderId}:`, err.message);
            }
        }

        const retried = await retryLateRefunds();
        if (cancelled || retried) console.log(`Payment expiry job: cancelled ${cancelled}, late refunds retried ${retried}`);
    } catch (err) {
        console.error('Payment expiry job failed:', err.message);
    } finally {
        running = false;
    }
};

// Interval: PAYMENT_EXPIRY_SWEEP_SECONDS (default 60, minimum 10)
const startPaymentExpiryJob = () => {
    const seconds = intFromEnv('PAYMENT_EXPIRY_SWEEP_SECONDS', 60, 10);
    const timer = setInterval(runOnce, seconds * 1000);
    timer.unref();
    console.log(`Payment expiry job running every ${seconds}s`);
    return timer;
};

module.exports = { startPaymentExpiryJob, runOnce };
