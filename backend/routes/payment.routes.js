const express = require('express');
const rateLimit = require('express-rate-limit');
const authMiddleware = require('../middlewares/auth.middlewares');
const { createPaymentOrder, verifyPayment, getPaymentStatus } = require('../controllers/payment.controller');
const routes = express.Router();

// Rate limit per logged-in user (limiter runs after auth)
const paymentLimiter = (max) => rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.user.id}`,
    validate: { keyGeneratorIpFallback: false },
    message: { msg: 'Too many payment requests. Please try again later.' },
});

routes.post('/create-order', authMiddleware, paymentLimiter(20), createPaymentOrder);
routes.post('/verify', authMiddleware, paymentLimiter(30), verifyPayment);
routes.get('/status/:orderId', authMiddleware, getPaymentStatus);

// POST /webhook is mounted in server.js (needs express.raw before express.json)

module.exports = routes;
