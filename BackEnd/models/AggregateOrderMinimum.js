import mongoose from "mongoose";

const quantity = { type: Number, required: true, min: 0, validate: Number.isSafeInteger };
const schema = new mongoose.Schema({
  _id: String,
  enabled: { type: Boolean, required: true },
  mode: { type: String, enum: ["COMMON", "STORE_TYPE"], required: true },
  common: quantity,
  byStoreType: { RETAILER: quantity, WHOLESALER: quantity, DISTRIBUTOR: quantity, HORECA: quantity },
  revision: quantity,
});

export default mongoose.model("AggregateOrderMinimum", schema);
