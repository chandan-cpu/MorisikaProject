require('dotenv').config();
const Razorpay = require('razorpay');

const required = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
    // Fail at startup rather than at the first payment
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
});

module.exports = razorpay;
