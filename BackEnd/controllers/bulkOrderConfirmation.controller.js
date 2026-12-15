import mongoose from "mongoose";
import Order from "../models/Order.js";
import OrderConfirmationBatch from "../models/OrderConfirmationBatch.js";
import { workspaceFilter } from "../services/orderWorkspace.service.js";
import { warehouseFilter } from "../services/warehouseAccess.service.js";
import { withStoreLocks } from "../services/storeOperation.service.js";
import { withLock } from "../services/payment.service.js";
import { confirmPlacedOrder } from "../services/orderConfirmation.service.js";
import { restrictTeamFilters } from "../services/teamScope.service.js";

const MAX_SELECTION = 5000;
const RESULT_PAGE_SIZE = 50;
const resultKeys = { CONFIRMED: "confirmed", SKIPPED: "skipped", FAILED: "failed" };
const invalid = (message, status = 400) => Object.assign(new Error(message), { status });
const warehouseIdOf = req => req.warehouseScope?.warehouseId ?? null;
const ownerOf = user => `${user.role}:${String(user.id || user.employeeId || "admin")}`;
const publicFields = { count: 1, valuePaise: 1, unavailable: 1, processed: 1, confirmed: 1, skipped: 1, failed: 1 };
const summary = batch => ({ success: true, batchId: String(batch._id), count: batch.count, totalAmount: batch.valuePaise / 100, unavailable: batch.unavailable,
  processed: batch.processed, confirmed: batch.confirmed, skipped: batch.skipped, failed: batch.failed, complete: batch.processed === batch.count });

const handle = action => async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  try { res.json(await action(req)); }
  catch (error) {
    if (!error.status) console.error("BULK CONFIRMATION:", error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Could not finish the request. Retry this batch to check its progress." });
  }
};

function idList(ids) {
  if (!Array.isArray(ids) || ids.length > MAX_SELECTION || ids.some(id => typeof id !== "string" || !id.trim() || id.length > 100)) {
    throw invalid("The selected order identifiers are invalid.");
  }
  return [...new Set(ids)];
}

export const previewBulkConfirmation = handle(async req => {
  const input = req.body || {};
  const warehouseId = warehouseIdOf(req);
  const all = input.allFiltered === true;
  const ids = idList(all ? input.excludedOrderIds ?? [] : input.orderIds);
  if (!all && !ids.length) throw invalid("Select at least one eligible order.");
  let filter = { ...warehouseFilter(warehouseId), orderId: { $in: ids } };
  if (all) {
    if (!input.filters || typeof input.filters !== "object" || Array.isArray(input.filters)
      || Object.keys(input.filters).some(key => !["q", "agentId", "consumerId", "from", "to", "dateBasis", "status", "partnerId"].includes(key))) throw invalid("Choose valid order filters.");
    const { filter: matching, statusMatch } = await workspaceFilter(input.filters, warehouseId, restrictTeamFilters(req.warehouseScope));
    filter = { $and: [matching, statusMatch, { orderId: { $nin: ids } }] };
  }
  const orders = await Order.find({ ...filter, status: "PLACED" }).select("orderId consumerId revision totalAmount")
    .sort({ _id: 1 }).limit(MAX_SELECTION + 1).lean();
  if (orders.length > MAX_SELECTION) throw invalid(`Narrow your filters to confirm up to ${MAX_SELECTION.toLocaleString("en-IN")} orders at a time.`);
  if (!orders.length) throw invalid("No selected orders are still eligible in this workspace.", 409);
  const batch = await OrderConfirmationBatch.create({ owner: ownerOf(req.user), warehouseId, count: orders.length,
    valuePaise: orders.reduce((total, order) => total + Math.round(order.totalAmount * 100), 0),
    unavailable: all ? 0 : ids.length - orders.length, expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    items: orders.map(order => ({ orderId: order.orderId, consumerId: order.consumerId, revision: order.revision || 0 })),
  });
  return summary(batch);
});

function batchFilter(req) {
  if (!mongoose.isValidObjectId(req.params.batchId)) throw invalid("Confirmation batch not found.", 404);
  return { _id: new mongoose.Types.ObjectId(req.params.batchId), owner: ownerOf(req.user), ...warehouseFilter(warehouseIdOf(req)) };
}

export const readBulkConfirmation = handle(async req => {
  const outcome = req.query.outcome || "CONFIRMED";
  const page = Number(req.query.page || 1);
  if (!Object.hasOwn(resultKeys, outcome) || !Number.isSafeInteger(page) || page < 1 || page > 1000) throw invalid("Choose a valid result page.");
  const [batch] = await OrderConfirmationBatch.aggregate([{ $match: batchFilter(req) }, { $project: {
    ...publicFields, results: { $slice: [{ $filter: { input: "$items", as: "item", cond: { $eq: ["$$item.outcome", outcome] } } }, (page - 1) * RESULT_PAGE_SIZE, RESULT_PAGE_SIZE] },
  } }]);
  if (!batch) throw invalid("Confirmation batch not found.", 404);
  return { ...summary(batch), results: batch.results.map(({ orderId, outcome, reason, warning }) => ({ orderId, outcome, reason, warning })),
    page, pages: Math.max(1, Math.ceil(batch[resultKeys[outcome]] / RESULT_PAGE_SIZE)) };
});

export const advanceBulkConfirmation = handle(async req => {
  const offset = req.body?.offset;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > MAX_SELECTION) throw invalid("Refresh batch progress before continuing.");
  const filter = batchFilter(req);
  const fetchBatch = () => OrderConfirmationBatch.findOne(filter, publicFields).lean();
  if (!await OrderConfirmationBatch.exists(filter)) throw invalid("Confirmation batch not found.", 404);
  const locked = await withLock(`bulk-order-confirmation:${filter._id}`, async () => {
    const batch = await OrderConfirmationBatch.findOne(filter, { ...publicFields, items: { $slice: [offset, 1] } }).lean();
    if (!batch) throw invalid("Confirmation batch not found.", 404);
    // A retried request for this offset returns progress and never advances
    // another order. The client must acknowledge the latest saved progress.
    if (batch.processed !== offset || batch.processed === batch.count) return summary(batch);
    const item = batch.items[0];
    const record = async (outcome, { reason, warning, session } = {}) => {
      const path = `items.${offset}`;
      const saved = await OrderConfirmationBatch.updateOne({ ...filter, processed: offset }, {
        $set: { [`${path}.outcome`]: outcome, ...(reason && { [`${path}.reason`]: reason }), ...(warning && { [`${path}.warning`]: warning }) },
        $inc: { processed: 1, [resultKeys[outcome]]: 1 }, $unset: { expiresAt: "" },
      }, { session });
      if (!saved.matchedCount) throw invalid("Batch progress changed. Refresh before continuing.", 409);
    };
    try {
      await withStoreLocks(item.consumerId ? [item.consumerId] : [], () => confirmPlacedOrder({
        orderId: item.orderId, user: req.user, expectedRevision: item.revision, warehouseId: warehouseIdOf(req), uploadTimeout: 8000,
        saveResult: (session, assignment) => record("CONFIRMED", { session, warning: assignment.warning }),
      }));
    } catch (error) {
      // If the DB committed and only a post-commit side effect failed, the
      // ledger already contains the success. Never overwrite it on retry.
      const progress = await fetchBatch();
      if (progress?.processed === offset) {
        if (!error.status) console.error("BULK CONFIRM FAILED:", item.orderId, error.message);
        await record(error.confirmationSkipped ? "SKIPPED" : "FAILED", { reason: error.status ? error.message : "Confirmation failed. Review this order and try again." });
      }
    }
    return summary(await fetchBatch());
  }, { leaseMs: 10 * 60 * 1000 });
  if (!locked.busy) return locked.value;
  const latest = await fetchBatch();
  if (!latest) throw invalid("Confirmation batch not found.", 404);
  return { ...summary(latest), busy: true };
});
