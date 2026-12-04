import mongoose from "mongoose";

const itemSchema = new mongoose.Schema({
  orderId: String,
  consumerId: String,
  revision: Number,
  outcome: { type: String, enum: ["CONFIRMED", "SKIPPED", "FAILED"] },
  reason: String,
  warning: String,
}, { _id: false });

const batchSchema = new mongoose.Schema({
  owner: { type: String, required: true },
  warehouseId: String,
  count: { type: Number, required: true },
  valuePaise: { type: Number, required: true },
  unavailable: { type: Number, default: 0 },
  processed: { type: Number, default: 0 },
  confirmed: { type: Number, default: 0 },
  skipped: { type: Number, default: 0 },
  failed: { type: Number, default: 0 },
  items: [itemSchema],
  expiresAt: { type: Date, expires: 0 },
}, { timestamps: true });

export default mongoose.model("OrderConfirmationBatch", batchSchema);
