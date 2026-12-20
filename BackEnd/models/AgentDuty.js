import mongoose from "mongoose";

// The existing unique open-shift index is shared. Agent codes are generated
// by the server; delivery identities use a separate, reserved namespace.
export const deliveryDutyId = id => "DP:" + String(id);
export const dutyOwnerId = user => user.role === "DELIVERY_PARTNER" ? deliveryDutyId(user.id) : user.agentId;

const shiftSchema = new mongoose.Schema({
  agentId: { type: String, required: true },
  warehouseId: { type: String, default: null },
  deviceId: { type: String, required: true, select: false },
  startedAt: { type: Date, required: true },
  endedAt: Date,
  endRecordedAt: { type: Date, select: false },
  open: { type: Boolean, default: true },
  positionBatches: { type: Number, default: 0, select: false },
});
shiftSchema.index({ agentId: 1 }, { unique: true, partialFilterExpression: { open: true } });
shiftSchema.index({ agentId: 1, startedAt: -1 });
shiftSchema.index({ warehouseId: 1, startedAt: -1 });

const positionSchema = new mongoose.Schema({
  shiftId: { type: mongoose.Schema.Types.ObjectId, required: true },
  latitude: { type: Number, required: true },
  longitude: { type: Number, required: true },
  accuracy: { type: Number, required: true },
  capturedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
});
positionSchema.index({ shiftId: 1, capturedAt: -1 }, { unique: true });
positionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const loginSchema = new mongoose.Schema({
  agentId: { type: String, required: true },
  warehouseId: { type: String, default: null },
  date: { type: String, required: true },
  firstAt: Date,
  lastAt: Date,
  expiresAt: Date,
});
loginSchema.index({ agentId: 1, warehouseId: 1, date: 1 }, { unique: true });
loginSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AgentDuty = mongoose.model("AgentDuty", shiftSchema);
export const AgentDutyPosition = mongoose.model("AgentDutyPosition", positionSchema);
export const AgentDutyLogin = mongoose.model("AgentDutyLogin", loginSchema);
