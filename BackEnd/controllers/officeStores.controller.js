import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import mongoose from "mongoose";
import Store from "../models/store.js";
import Agent from "../models/Agent.js";
import AdminAudit from "../models/AdminAudit.js";
import cloudinary from "../config/cloudinary.js";
import { actorOf, hash, refuse } from "../services/adminManagement.service.js";
import { managerOf } from "../services/storeAccess.service.js";
import { readStoreDirectory } from "../services/storeDirectory.service.js";
import { withStoreLocks } from "../services/storeOperation.service.js";
import { withStorePhoneLock } from "../services/storePhone.service.js";
import { storeCoverage } from "../services/storeCoverage.service.js";
import { readStoreDetailChanges, storeDetailSnapshot } from "../utils/storeDetailChanges.js";
import { agentMaySignIn } from "../utils/agentAccess.js";

const can = (user, permission) => user.role === "ADMIN" || user.permissions?.[permission] === true;
const handle = work => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try { return res.json(await work(req)); }
  catch (error) {
    if (req.file?.filename && !req.storePhotoSaved) await cloudinary.uploader.destroy(req.file.filename).catch(() => {});
    if (!error.status) console.error("OFFICE STORE ERROR:", error);
    return res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Could not complete the store operation. Refresh and try again." });
  }
};

export const listOfficeStores = handle(req => readStoreDirectory(req.query, true));
export const officeStoreOptions = handle(async () => {
  const agents = await Agent.find({ agentId: { $type: "string" } }).select("agentId name status accessStatus").sort({ name: 1, agentId: 1 }).lean();
  return { success: true, agents: agents.map(agent => ({ agentId: agent.agentId, name: agent.name, eligible: agentMaySignIn(agent) })) };
});

const version = input => {
  const value = typeof input === "string" && /^\d+$/.test(input) ? Number(input) : input;
  if (!Number.isSafeInteger(value) || value < 0) refuse("Refresh the store before making changes.");
  return value;
};

export const updateOfficeStore = handle(async req => {
  const { consumerId } = req.params;
  const changes = readStoreDetailChanges(req.body?.changes, req.file, { office: true });
  if (Object.hasOwn(changes, "storeType") && !can(req.user, "canChangeStoreType")) refuse("You do not have permission to change the store type.", 403);
  if (Object.keys(changes).some(key => key !== "storeType") && !can(req.user, "canEditStores")) refuse("You do not have permission to edit store details.", 403);
  const detailsVersion = version(req.body.expectedDetailsVersion);
  const ownershipVersion = version(req.body.expectedOwnershipVersion);
  const actor = actorOf(req.user);
  const commit = () => mongoose.connection.transaction(async session => {
    const store = await Store.findOne({ consumerId }).session(session).lean();
    if (!store) refuse("Store not found.", 404);
    if ((store.detailsVersion || 0) !== detailsVersion || (store.ownershipVersion || 0) !== ownershipVersion) {
      refuse("Store details or assignment changed. Refresh before saving.", 409);
    }
    const fields = Object.keys(changes).filter(key => !isDeepStrictEqual(store[key], changes[key]));
    if (!fields.length) refuse("There are no changes to save.");
    const patch = storeDetailSnapshot(changes, fields);
    if (patch.phone && await Store.exists({ consumerId: { $ne: consumerId }, phone: patch.phone }).session(session)) {
      refuse("Another store already uses this phone number.", 409);
    }
    if (patch.address && (await storeCoverage(managerOf(store), [{ address: patch.address }], session, true)).length) {
      refuse("The new address is outside the current agent's assigned coverage.", 409);
    }
    await Store.updateOne({ _id: store._id }, {
      $set: patch, $inc: { detailsVersion: 1, ...(patch.storeType && { storeTypeVersion: 1 }) },
    }, { session, runValidators: true });
    await AdminAudit.create([{
      requestId: crypto.randomUUID(), requestHash: hash({ consumerId, detailsVersion, patch }),
      action: "EDIT_STORE_DETAILS", actor, consumerIds: [consumerId], outcome: "COMPLETED",
      sourceAgentId: managerOf(store),
      details: { before: storeDetailSnapshot(store, fields), after: patch },
    }], { session });
    return { success: true, detailsVersion: detailsVersion + 1 };
  });
  const result = await withStoreLocks([consumerId], () => changes.phone ? withStorePhoneLock(changes.phone, commit) : commit());
  req.storePhotoSaved = true;
  return result;
});
