const mongoose = require('mongoose');

// One row per Razorpay webhook event id, so redelivered events are ignored.
const WebhookEventSchema = new mongoose.Schema({
    eventId: { type: String, required: true, unique: true },
    event: { type: String, required: true },
}, { timestamps: true });

module.exports = mongoose.model('WebhookEvent', WebhookEventSchema);
