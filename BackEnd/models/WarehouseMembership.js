import mongoose from "mongoose";

const schema = new mongoose.Schema({
  warehouseId: { type: String, required: true, immutable: true },
  employee: { type: mongoose.Schema.Types.ObjectId, ref: "Employee", required: true, immutable: true },
  permissions: { type: Map, of: Boolean, default: () => ({}) },
  active: { type: Boolean, default: true },
  revision: { type: Number, default: 1 },
}, { timestamps: true });
schema.index({ warehouseId: 1, employee: 1 }, { unique: true });
schema.index({ employee: 1, active: 1 });

export default mongoose.model("WarehouseMembership", schema);
