import AdminAudit from "../models/AdminAudit.js";
import Agent from "../models/Agent.js";
import Order from "../models/Order.js";
import { officeOrderScope } from "../services/warehouseAccess.service.js";
import { staffRemovalReview, visibleRemovalReview } from "../services/staffRemovalReview.service.js";
import { changePartnerAccess, releasePartnerOrder, reviewPartnerRemoval } from "../services/deliveryPartnerRemoval.service.js";
import { readStoreDirectory } from "../services/storeDirectory.service.js";
import { actorOf, changeAgentAccess, previewTransfer, transferStores, previewRemoval, removeStore } from "../services/adminManagement.service.js";
import { previewAgentPurge, purgeAgent } from "../services/agentPurge.service.js";
import { previewStorePurge, purgeStore } from "../services/storePurge.service.js";
import { previewDeliveryPartnerPurge, purgeDeliveryPartner } from "../services/deliveryPartnerPurge.service.js";
import { getMediaCleanup, processMediaCleanup } from "../services/mediaCleanup.service.js";

const handle = (fn) => async (req, res) => {
  try { res.setHeader("Cache-Control", "no-store"); return res.json(await fn(req)); }
  catch (error) {
    if (!error.status) console.error("ADMIN MANAGEMENT ERROR:", error);
    return res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "The operation could not be confirmed. Refresh and retry with the same request ID." });
  }
};
export const setAgentAccess = handle((req) => changeAgentAccess(req.params.agentId, req.body || {}, actorOf(req.user)));
export const getAgentAccessReview = handle(async req => {
  const id = req.params.agentId;
  if (!await Agent.exists({ agentId: id })) throw Object.assign(new Error("Agent not found."), { status: 404 });
  return visibleRemovalReview(await staffRemovalReview("AGENT", id, { includeStores: req.query.action === "DELETE" }), req.user);
});
export const getPartnerAccessReview = handle(async req => visibleRemovalReview(await reviewPartnerRemoval(req.params.partnerId), req.user));
export const setPartnerAccess = handle(req => changePartnerAccess(req.params.partnerId, req.body || {}, req.user));
export const unassignPartnerOrder = handle(req => releasePartnerOrder(req.params.partnerId, req.params.orderId, req.body?.requestId, req.user));
export const getTransferPreview = handle(async (req) => {
  const { payload: _payload, ...data } = await previewTransfer(req.body || {});
  return { success: true, ...data };
});
export const executeTransfer = handle((req) => transferStores(req.body || {}, actorOf(req.user)));
export const getRemovalPreview = handle(async (req) => {
  const { payload: _payload, ...data } = await previewRemoval(req.params.consumerId);
  return { success: true, ...data };
});
export const executeRemoval = handle((req) => removeStore(req.params.consumerId, req.body || {}, actorOf(req.user)));
export const getAgentPurgePreview = handle(async req => visibleRemovalReview(await previewAgentPurge(req.params.agentId), req.user));
export const executeAgentPurge = handle((req) => purgeAgent(req.params.agentId, req.body || {}, actorOf(req.user)));
export const getStorePurgePreview = handle((req) => previewStorePurge(req.params.consumerId));
export const executeStorePurge = handle((req) => purgeStore(req.params.consumerId, req.body || {}, actorOf(req.user)));
export const getDeliveryPartnerPurgePreview = handle(async req => visibleRemovalReview(await previewDeliveryPartnerPurge(req.params.partnerId), req.user));
export const executeDeliveryPartnerPurge = handle(req => purgeDeliveryPartner(req.params.partnerId, req.body || {}, actorOf(req.user)));
const cleanupBatch = async (req, retry) => {
  const record = await AdminAudit.findOne({ requestId: req.params.requestId, action: { $in: ["PURGE_TEST_AGENT", "PURGE_TEST_STORE", "PURGE_TEST_DELIVERY_PARTNER", "REMOVE_STORE"] }, outcome: "COMPLETED" }).select("action result.unrecognizedFiles").lean();
  if (!record) throw Object.assign(new Error("Completed deletion batch not found"), { status: 404 });
  const permission = record.action === "PURGE_TEST_DELIVERY_PARTNER" ? "canManageDeliveryPartners" : "canManageAgents";
  if (req.user.role !== "ADMIN" && req.user.permissions?.[permission] !== true) throw Object.assign(new Error("You do not have permission for this cleanup"), { status: 403 });
  return { success: true, unrecognizedFiles: record.result?.unrecognizedFiles || 0, cleanup: await (retry ? processMediaCleanup : getMediaCleanup)(req.params.requestId) };
};
export const getCleanupStatus = handle((req) => cleanupBatch(req, false));
export const retryCleanup = handle((req) => cleanupBatch(req, true));
export const getManagedStores = handle(req => readStoreDirectory(req.query));
export const getManagementAudit = handle(async (req) => {
  const filter = req.query.agentId ? { $or: [{ sourceAgentId: String(req.query.agentId) }, { destinationAgentId: String(req.query.agentId) }] } : {};
  if (req.user.role !== "ADMIN") filter.action = { $in: [
    ...(req.user.permissions?.canManageAgents === true ? ["AGENT_ACCESS", "TRANSFER_STORES", "REMOVE_STORE", "RESTORE_STORE", "PURGE_TEST_AGENT", "PURGE_TEST_STORE"] : []),
    ...(req.user.permissions?.canManageDeliveryPartners === true ? ["PURGE_TEST_DELIVERY_PARTNER", "DELIVERY_PARTNER_ACCESS", "UNASSIGN_DELIVERY_PARTNER"] : []),
  ] };
  const records = await AdminAudit.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  const release = row => row.action === "UNASSIGN_DELIVERY_PARTNER";
  if (req.user.role === "ADMIN" || !records.some(release)) return { success: true, data: records };
  const scope = await officeOrderScope(req.user, "canGetAllOrders");
  const visible = new Set(await Order.distinct("orderId", {
    ...scope, orderId: { $in: records.filter(release).map(row => row.details?.orderId).filter(Boolean) },
  }));
  return { success: true, data: records.filter(row => !release(row) || visible.has(row.details?.orderId)) };
});
