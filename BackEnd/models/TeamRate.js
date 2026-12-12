import mongoose from "mongoose";

const schema = new mongoose.Schema({
  warehouseId: { type: String, required: true },
  agentId: { type: String, default: "" },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  prices: { type: Map, of: Number, required: true },
}, { timestamps: true });
schema.index({ warehouseId: 1, agentId: 1, product: 1 }, { unique: true });
schema.index({ product: 1 });

export default mongoose.model("TeamRate", schema);
