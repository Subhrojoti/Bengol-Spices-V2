import mongoose from "mongoose";
import crypto from "node:crypto";
import DispatchMapping from "../models/DispatchMapping.js";
import Agent from "../models/Agent.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import AdminAudit from "../models/AdminAudit.js";
import { actorOf } from "../services/deliveryTrail.service.js";
import { assignmentPartnerScope, guardPartnerAssignment } from "../services/deliveryPartnerActivity.service.js";
import { warehouseFilter } from "../services/warehouseAccess.service.js";
import { guardTeam } from "../services/teamScope.service.js";

const validAgent = value => typeof value === "string" && value.trim().length > 0 && value.length <= 100;
const validPartner = value => typeof value === "string" && mongoose.isObjectIdOrHexString(value);
const validTime = value => typeof value === "string" && value.length <= 32 && Number.isFinite(Date.parse(value));
const grants = ["canGetAllOrders", "canAssignDelivery"];

export const getDispatchMappings = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const workspace = req.warehouseScope?.warehouseId ?? null;
    const [agents, partners] = await Promise.all([
      Agent.find({ status: "APPROVED", accessStatus: { $in: [null, "ACTIVE"] }, ...warehouseFilter(workspace) }).select("agentId name").sort({ name: 1 }).lean(),
      DeliveryPartner.find(assignmentPartnerScope(workspace)).select("name status").sort({ name: 1 }).lean(),
    ]);
    const mappings = await DispatchMapping.find({ ...warehouseFilter(workspace),
      ...(workspace && { agentId: { $in: agents.map(agent => agent.agentId) }, partnerId: { $in: partners.map(p => p._id) } }),
    }).select("agentId partnerId updatedAt enabled").lean();
    res.json({ success: true, mappings, agents, partners });
  } catch { res.status(500).json({ success: false, message: "Could not load delivery mappings" }); }
};
export const saveDispatchMapping = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const { agentId, partnerId, enabled, expectedUpdatedAt } = req.body || {};
  if (!validAgent(agentId) || !validPartner(partnerId) || typeof enabled !== "boolean" ||
      (expectedUpdatedAt != null && !validTime(expectedUpdatedAt))) {
    return res.status(400).json({ success: false, message: "Choose an agent, delivery partner and assignment setting" });
  }
  try {
    const workspace = req.warehouseScope?.warehouseId ?? null;
    const actor = await actorOf(req.user);
    const result = await mongoose.connection.transaction(async session => {
      await guardTeam(workspace, req.user, session, grants);
      const agent = await Agent.findOne({ agentId, status: "APPROVED", accessStatus: { $in: [null, "ACTIVE"] }, ...warehouseFilter(workspace) }).session(session);
      const partner = await DeliveryPartner.findOne({ _id: partnerId, status: "ACTIVE", ...assignmentPartnerScope(workspace) }).session(session);
      if (!agent || !partner) return null;
      await Agent.updateOne({ _id: agent._id }, { $inc: { managementVersion: 1 } }, { session, timestamps: false });
      await guardPartnerAssignment(partner._id, session, workspace, { allowTeamForMain: true });
      const previous = await DispatchMapping.findOne({ agentId: agent.agentId }).session(session).lean();
      // Older Main clients omit the precondition. Null means the form saw no rule.
      if (expectedUpdatedAt !== undefined) {
        const sameScope = previous && (previous.warehouseId ?? null) === workspace;
        const visible = sameScope && (!workspace || await DeliveryPartner.exists({ _id: previous.partnerId, warehouseId: workspace }).session(session));
        if (expectedUpdatedAt === null ? visible : !visible || +previous.updatedAt !== Date.parse(expectedUpdatedAt)) {
          throw Object.assign(new Error("This mapping changed. Review the refreshed assignment before saving."), { status: 409 });
        }
      }
      const mapping = await DispatchMapping.findOneAndUpdate({ agentId: agent.agentId }, { $set: { warehouseId: workspace, partnerId: partner._id, enabled, updatedBy: actor } }, { upsert: true, returnDocument: "after", session });
      const requestId = crypto.randomUUID();
      await AdminAudit.create([{ requestId, requestHash: crypto.createHash("sha256").update(requestId).digest("hex"), action: "UPDATE_DISPATCH_MAPPING", actor, sourceAgentId: agent.agentId, outcome: "COMPLETED", details: { previous, updated: mapping.toObject() } }], { session });
      return mapping;
    });
    if (!result) return res.status(400).json({ success: false, message: "Agent or active delivery partner not found" });
    res.json({ success: true, mapping: result });
  } catch (error) { console.error("DISPATCH MAPPING ERROR:", error.message); res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Could not save mapping. Refresh before retrying." }); }
};

export const revokeDispatchMapping = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const { agentId } = req.params;
  const { partnerId, updatedAt } = req.body || {};
  if (!validAgent(agentId) || !validPartner(partnerId) || !validTime(updatedAt)) return res.status(400).json({ success: false, message: "Refresh and select the mapping to revoke" });
  try {
    const workspace = req.warehouseScope?.warehouseId ?? null;
    const actor = await actorOf(req.user);
    const result = await mongoose.connection.transaction(async session => {
      await guardTeam(workspace, req.user, session, grants);
      const previous = await DispatchMapping.findOne({ agentId, ...warehouseFilter(workspace) }).session(session).lean();
      if (!previous) return { alreadyRevoked: true };
      if (String(previous.partnerId) !== String(partnerId) || new Date(previous.updatedAt).getTime() !== Date.parse(updatedAt)) throw Object.assign(new Error("This mapping changed. Refresh and review it before revoking."), { status: 409 });
      await DispatchMapping.deleteOne({ _id: previous._id }, { session });
      const requestId = crypto.randomUUID();
      await AdminAudit.create([{ requestId, requestHash: crypto.createHash("sha256").update(requestId).digest("hex"), action: "REVOKE_DISPATCH_MAPPING", actor, sourceAgentId: agentId, outcome: "COMPLETED", details: { previous, existingOrderAssignmentsPreserved: true } }], { session });
      return { alreadyRevoked: false };
    });
    res.json({ success: true, ...result, message: "Mapping revoked. Already assigned orders are unchanged." });
  } catch (error) { console.error("REVOKE DISPATCH MAPPING ERROR:", error.message); res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Could not revoke mapping. Refresh before retrying." }); }
};
