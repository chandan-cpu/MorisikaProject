const mongoose = require('mongoose');

// One Razorpay payment attempt-group per order. Never stores card data.
const PaymentSchema = new mongoose.Schema({
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    orderId: { type: String, required: true, index: true }, // public order id (ORD-...)
    razorpayOrderId: { type: String, required: true, unique: true },
    razorpayPaymentId: { type: String, default: null, index: true },
    amountPaise: { type: Number, required: true },
    currency: { type: String, default: 'INR' },
    status: {
        type: String,
        enum: ['created', 'captured', 'failed', 'refunded', 'partially_refunded'],
        default: 'created',
    },
    failureCode: { type: String, default: null },
    capturedAt: { type: Date },
    // Sum of refunds that are pending or processed (failed refunds are released).
    // Refund requests reserve their amount here with a conditional update, so concurrent
    // refunds can never exceed the captured amount.
    refundedPaise: { type: Number, default: 0 },
    refunds: [
        {
            razorpayRefundId: { type: String },
            amountPaise: { type: Number },
            status: { type: String, enum: ['pending', 'processed', 'failed'], default: 'pending' },
            reason: { type: String, default: '' },
            // admin = admin endpoint, cancel = order cancelled after payment,
            // late_payment = payment arrived for an expired/cancelled order, dashboard = made in Razorpay dashboard
            source: { type: String, enum: ['admin', 'cancel', 'late_payment', 'dashboard'], default: 'admin' },
            requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
            createdAt: { type: Date, default: Date.now },
        },
    ],
    // Payment captured after the order was cancelled/expired (money must go back)
    lateCapture: { type: Boolean, default: false },
    lateRefundAttempts: { type: Number, default: 0 },
    // Set when automatic handling failed and an admin has to look at this payment
    needsAdminReview: { type: Boolean, default: false },
}, { timestamps: true });

module.exports = mongoose.model('Payment', PaymentSchema);
