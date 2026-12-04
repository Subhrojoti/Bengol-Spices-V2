import crypto from "node:crypto";
import mongoose from "mongoose";
import AggregateOrderMinimum from "../models/AggregateOrderMinimum.js";
import AdminAudit from "../models/AdminAudit.js";
import { actorOf, hash } from "../services/adminManagement.service.js";
import { findManagedStore } from "../services/storeAccess.service.js";
import { AGGREGATE_SETTINGS_ID, readAggregateSettings, requiredOrderPackets } from "../services/aggregateOrderMinimum.service.js";
import { STORE_TYPES } from "../utils/pricing.js";

const whole = value => Number.isSafeInteger(value) && value >= 0;
const failed = (res, status, message) => res.status(status).json({ success: false, message });

export const getAggregateMinimumSettings = async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    return res.json({ success: true, settings: await readAggregateSettings() });
  } catch {
    return failed(res, 500, "Could not load the order minimum settings.");
  }
};

export const updateAggregateMinimum = async (req, res) => {
  const { enabled, mode, common, byStoreType, expectedRevision } = req.body || {};
  if (typeof enabled !== "boolean" || !["COMMON", "STORE_TYPE"].includes(mode) || !whole(common) || !whole(expectedRevision)
    || !byStoreType || typeof byStoreType !== "object" || Array.isArray(byStoreType)
    || Object.keys(byStoreType).length !== STORE_TYPES.length || STORE_TYPES.some(type => !whole(byStoreType[type]))) {
    return failed(res, 400, "Enter a non-negative whole number for each minimum.");
  }
  const settings = { enabled, mode, common, byStoreType: Object.fromEntries(STORE_TYPES.map(type => [type, byStoreType[type]])) };
  try {
    const after = await mongoose.connection.transaction(async session => {
      const before = await readAggregateSettings(session);
      if (before.revision !== expectedRevision) return null;
      if (before.enabled === enabled && before.mode === mode && before.common === common
        && STORE_TYPES.every(type => before.byStoreType[type] === byStoreType[type])) return before;
      const next = { ...settings, revision: before.revision + 1 };
      await AggregateOrderMinimum.updateOne({ _id: AGGREGATE_SETTINGS_ID }, { $set: next }, { upsert: true, session, runValidators: true });
      await AdminAudit.create([{
        requestId: crypto.randomUUID(), requestHash: hash(next), action: "UPDATE_AGGREGATE_ORDER_MINIMUM",
        actor: actorOf(req.user), outcome: "COMPLETED", details: { before, after: next },
      }], { session });
      return next;
    });
    if (!after) return failed(res, 409, "These settings changed. Refresh before saving.");
    return res.json({ success: true, settings: after });
  } catch (error) {
    if (error.code === 11000) return failed(res, 409, "These settings changed. Refresh before saving.");
    console.error("UPDATE ORDER MINIMUM ERROR:", error);
    return failed(res, 500, "Could not save the order minimum settings.");
  }
};

export const getStoreOrderMinimum = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const store = await findManagedStore(req.params.consumerId, req.user.agentId).select("storeType").lean();
    if (!store) return failed(res, 404, "Store not found.");
    return res.json({ success: true, requiredPackets: await requiredOrderPackets(store.storeType) });
  } catch {
    return failed(res, 500, "Could not load the minimum for this store.");
  }
};
