import mongoose from "mongoose";

const schema = new mongoose.Schema({
  warehouseId: { type: String, required: true, unique: true, immutable: true },
  name: { type: String, required: true },
  teamLeader: { type: mongoose.Schema.Types.ObjectId, ref: "Employee" },
  teamCashVerification: { type: Boolean, default: false },
  teamGrants: { type: Map, of: Boolean },
  teamWriteVersion: { type: Number, select: false },
  address: { street: String, state: String, city: String, pincode: String },
  location: { latitude: Number, longitude: Number },
  contact: { name: String, phone: String, email: String },
  status: { type: String, enum: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
  revision: { type: Number, default: 0 },
}, { timestamps: true });
schema.index({ teamLeader: 1 }, { unique: true, sparse: true });

export default mongoose.model("Warehouse", schema);
