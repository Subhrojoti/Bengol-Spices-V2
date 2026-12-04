import mongoose from "mongoose";
import Store from "../models/store.js";
import StoreChangeRequest from "../models/StoreChangeRequest.js";
import { findManagedStore, managerOf } from "../services/storeAccess.service.js";
import { actorOf } from "../services/deliveryTrail.service.js";
import { readStoreDetailChanges, storeDetailSnapshot, STORE_DETAIL_FIELDS as fields } from "../utils/storeDetailChanges.js";
import { storeCoverage } from "../services/storeCoverage.service.js";
import cloudinary from "../config/cloudinary.js";
import { withStoreLocks } from "../services/storeOperation.service.js";
import { withStorePhoneLock } from "../services/storePhone.service.js";

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const isCurrent = (store, request) => store?.status === "ACTIVE" && managerOf(store) === request.agentId
  && (store.ownershipVersion || 0) === request.ownershipVersion && (store.detailsVersion || 0) === request.detailsVersion;
const handle = work => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try { await work(req, res); }
  catch (error) {
    if (req.file?.filename && !req.proposalOwnsPhoto) await cloudinary.uploader.destroy(req.file.filename).catch(() => {});
    if (!error.status && error.code !== 11000) console.error("STORE CHANGE ERROR:", error.message);
    res.status(error.status || (error.code === 11000 ? 409 : 500)).json({ success: false, message: error.status ? error.message : error.code === 11000 ? "A request for this store already exists. Refresh its history." : "Could not process the store request. Refresh before retrying." });
  }
};
const submit = async (req, res) => {
  if (Object.keys(req.body).some(key => !["changes", "clientRequestId"].includes(key))) fail("Only a change request and request identifier may be submitted");
  const store = await findManagedStore(req.params.consumerId, req.user.agentId).lean();
  if (!store) fail("Store not found or no longer managed by you", 404);
  const requestId = req.body.clientRequestId;
  if (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(requestId)) fail("A valid request identifier is required");
  const previous = await StoreChangeRequest.findOne({ agentId: req.user.agentId, clientRequestId: requestId }).lean();
  if (previous) {
    if (previous.consumerId !== store.consumerId) fail("Request identifier belongs to another store", 409);
    if (req.file?.filename) await cloudinary.uploader.destroy(req.file.filename).catch(() => {});
    req.proposalOwnsPhoto = true;
    return res.json({ success: true, request: previous, replayed: true });
  }
  if (await StoreChangeRequest.exists({ consumerId: store.consumerId, status: "PENDING" })) fail("This store already has a pending change request", 409);
  const changes = readStoreDetailChanges(req.body.changes, req.file);
  const request = await StoreChangeRequest.create({ consumerId: store.consumerId, agentId: req.user.agentId, clientRequestId: requestId,
    detailsVersion: store.detailsVersion || 0, ownershipVersion: store.ownershipVersion || 0, before: storeDetailSnapshot(store), proposed: changes });
  req.proposalOwnsPhoto = true;
  res.status(201).json({ success: true, request });
};
export const submitStoreChanges = handle((req, res) => withStoreLocks([req.params.consumerId], () => submit(req, res)));

export const listStoreChanges = handle(async (req, res) => {
  const filter = {};
  if (req.user.role === "AGENT") {
    if (!await findManagedStore(req.params.consumerId, req.user.agentId).select("_id")) fail("Store not found", 404);
    filter.consumerId = req.params.consumerId;
  } else {
    const status = req.query.status || "PENDING";
    if (typeof status !== "string" || !["PENDING", "APPROVED", "REJECTED", "ALL"].includes(status)) fail("Invalid request status");
    if (status !== "ALL") filter.status = status;
    if (typeof req.query.consumerId === "string" && req.query.consumerId.trim()) filter.consumerId = req.query.consumerId.trim().slice(0, 100);
  }
  const rawPage = req.query.page || "1";
  if (typeof rawPage !== "string" || !/^\d+$/.test(rawPage) || Number(rawPage) < 1 || Number(rawPage) > 1000000) fail("Invalid page");
  const total = await StoreChangeRequest.countDocuments(filter), pages = Math.max(1, Math.ceil(total / 25)), page = Math.min(Number(rawPage), pages);
  const requests = await StoreChangeRequest.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 25).limit(25).lean();
  if (req.user.role !== "AGENT") {
    const pending = requests.filter(request => request.status === "PENDING");
    if (pending.length) {
      const stores = await Store.find({ consumerId: { $in: pending.map(request => request.consumerId) } })
        .select("consumerId status registeredBy currentAgentId ownershipVersion detailsVersion").lean();
      const byId = new Map(stores.map(store => [store.consumerId, store]));
      for (const request of pending) request.approvalStale = !isCurrent(byId.get(request.consumerId), request);
    }
  }
  res.json({ success: true, requests, total, pages, page });
});

export const reviewStoreChanges = handle(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.requestId) || !["APPROVED", "REJECTED"].includes(req.body.decision) || typeof req.body.reason !== "string" || !req.body.reason.trim() || req.body.reason.length > 500) fail("Choose approve or reject and provide a review reason");
  const actor = await actorOf(req.user);
  const runReview = () => mongoose.connection.transaction(async session => {
    const request = await StoreChangeRequest.findOne({ _id: req.params.requestId }).session(session);
    if (!request) fail("Request not found", 404);
    if (request.status !== "PENDING") fail("This request was already reviewed. Refresh its history.", 409);
    if (req.body.decision === "APPROVED") {
      const store = await Store.findOne({ consumerId: request.consumerId, status: "ACTIVE" }).session(session);
      if (!isCurrent(store, request)) fail("Store details or ownership changed. Reject this stale request and ask for a fresh one.", 409);
      if (request.proposed.phone && await Store.exists({ consumerId: { $ne: store.consumerId }, phone: request.proposed.phone }).session(session)) fail("Another store already uses this phone number", 409);
      if (request.proposed.address) {
        if ((await storeCoverage(request.agentId, [{ address: request.proposed.address }], session, true)).length) fail("The requested address is outside the agent's assigned coverage", 409);
      }
      for (const key of fields) if (request.proposed[key] !== undefined) store[key] = request.proposed[key];
      store.detailsVersion = (store.detailsVersion || 0) + 1;
      await store.save({ session });
    }
    request.status = req.body.decision; request.reason = req.body.reason.trim(); request.reviewedAt = new Date(); request.reviewedBy = actor;
    await request.save({ session });
    return request;
  });
  const proposal = await StoreChangeRequest.findById(req.params.requestId).select("consumerId proposed.phone").lean();
  if (!proposal) fail("Request not found", 404);
  const request = await withStoreLocks([proposal.consumerId], () =>
    req.body.decision === "APPROVED" && proposal.proposed?.phone ? withStorePhoneLock(proposal.proposed.phone, runReview) : runReview());
  res.json({ success: true, request });
});
