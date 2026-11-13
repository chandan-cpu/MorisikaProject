const mongoose = require('mongoose');

// Audit trail of every stock change
const StockMovementSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  change: { type: Number, required: true },        // +10 / -2
  before: { type: Number, required: true },
  after: { type: Number, required: true },
  reason: {
    type: String,
    enum: ['restock', 'adjustment', 'order', 'order_cancelled', 'damaged', 'returned'],
    required: true,
  },
  orderId: { type: String },
  note: { type: String, default: '' },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

module.exports = mongoose.model('StockMovement', StockMovementSchema);
