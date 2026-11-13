# Razorpay Payment Plan (Approved)

Fixes to existing code: (1) checkout must use live product price and
discountPrice, not cart priceAtAddition; (2) server must add the Rs 40
shipping the UI shows; (3) reject inactive products (isActive) at checkout;
(4) admin TRANSITIONS must not allow pending -> shipped for unpaid orders.
Out of scope: Buy Now (isDirectBuy) stays unsupported.

## Phase 1 design
- New pricing.js: totals from live DB prices, discounts, shipping, in
  integer paise. The client never sends an amount.
- Payment model: Razorpay order id and payment id, amount in paise, status,
  refunds array.
- WebhookEvent model: unique event id to ignore duplicate webhooks.
- Order model: add razorpay payment method; refunded and partially_refunded
  payment statuses; fields for amount in paise, subtotal, shipping, and
  payment expiry time.
- Endpoints: POST /api/payment/create-order, POST /api/payment/verify,
  GET /api/payment/status/:orderId, POST /api/payment/webhook.
  /cart/checkout accepts razorpay; the cart is cleared only after payment
  succeeds.
- Webhook: mounted before express.json() using express.raw; HMAC-SHA256
  with the separate webhook secret and constant-time compare; drop
  duplicates by event id; handle payment.captured, order.paid,
  payment.failed. Every state change is a conditional update so verify and
  webhook can't both apply.
- Security: keys only in env variables, only the key id reaches the client,
  no card data stored or logged, rate-limit create-order and verify, fail
  at startup if keys are missing, add .env.example.

## Phase 2 (later)
Refunds, expiry cron job, late-payment handling.

## Phase 3 (later)
Client UI.
