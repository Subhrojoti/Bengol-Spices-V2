import mongoose from "mongoose";

const schema = new mongoose.Schema({
  warehouseId: { type: String, required: true, immutable: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true, immutable: true },
  available: { type: Number, required: true, min: 0 },
  reserved: { type: Number, required: true, min: 0, default: 0 },
}, { timestamps: true });
schema.index({ warehouseId: 1, product: 1 }, { unique: true });
schema.index({ product: 1 });

export default mongoose.model("WarehouseStock", schema);
