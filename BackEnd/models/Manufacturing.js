import mongoose from "mongoose";

const { Schema } = mongoose;
const rawMaterialSchema = new Schema({
  name: { type: String, required: true },
  nameKey: { type: String, required: true, unique: true },
  unit: { type: String, required: true },
  detailsVersion: { type: Number, default: 0 },
  balanceMilli: { type: Number, default: 0 },
  reorderMilli: { type: Number, required: true },
}, { timestamps: true });

const movementSchema = new Schema({
  _id: String,
  kind: { type: String, enum: ["PURCHASE", "USAGE", "PRODUCTION"], required: true },
  actor: { type: String, required: true },
  request: { type: String, required: true, select: false },
  itemId: { type: Schema.Types.ObjectId, required: true },
  name: String,
  sku: String,
  packSize: String,
  unit: String,
  packetsPerChain: Number,
  quantity: Number,
  balance: Number,
  unitCostPaise: Number,
  totalCostPaise: Number,
  mrpPaise: Number,
  batchNumber: String,
  note: String,
}, { timestamps: { createdAt: true, updatedAt: false } });
movementSchema.index({ kind: 1, createdAt: -1, _id: -1 });

export const RawMaterial = mongoose.model("RawMaterial", rawMaterialSchema);
export const ManufacturingMovement = mongoose.model("ManufacturingMovement", movementSchema);
