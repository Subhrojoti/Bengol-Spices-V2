import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
import Agent from "../models/Agent.js";
import Store from "../models/store.js";
import { COUNTED_ON, COUNTS_AS_COLLECTED } from "../utils/paymentVerification.js";
import { dateKeyOf, dayRange, monthKeyOf, monthRange } from "../utils/salesTarget.js";
import { RETURNED_STATUSES, FINANCIAL_RETURN_FILTER } from "./sales.service.js";
import { warehouseFilter, warehouseManagementEnabled } from "./warehouseAccess.service.js";
import { assignmentFilter } from "./storeAccess.service.js";

export const salesRanges = (now = new Date()) => {
  const day = dayRange(dateKeyOf(now));
  const weekday = new Date(day.start.getTime() + 330 * 60000).getUTCDay();
  return {
    daily: { start: day.start, end: new Date(now) },
    weekly: { start: new Date(day.start.getTime() - ((weekday + 6) % 7) * 86400000), end: new Date(now) },
    monthly: { start: monthRange(monthKeyOf(now)).start, end: new Date(now) },
    allTime: { start: new Date(0), end: new Date(now) },
  };
};

// Same return eligibility as sales.service. One order per payment, no line unwind:
// a collection cannot be multiplied by the number of products or returns.
const returnLookup = () => ({ $lookup: {
  from: "returns", localField: "orderId", foreignField: "orderId",
  pipeline: [
    { $match: { status: { $in: RETURNED_STATUSES }, ...FINANCIAL_RETURN_FILTER } },
    { $group: { _id: null, amount: { $sum: "$refund.amount" }, full: { $max: { $cond: [{ $gt: ["$refund.amount", 0] }, 0, 1] } } } },
    { $project: { refund: { amount: { $cond: ["$full", 0, "$amount"] } } } },
  ], as: "returned",
} });
const rangeFacet = (ranges, date, group) => Object.fromEntries(Object.entries(ranges).map(([key, range]) => [key, [
  { $match: { [date]: { $gte: range.start, $lte: range.end } } },
  { $group: { _id: null, ...(typeof group === "function" ? group(range) : group) } },
]]));
const round = (value) => Math.round((Number(value) || 0) * 100) / 100;

export const getSalesOverview = async (now = new Date(), warehouseId = null, { agentId, range } = {}) => {
  const ranges = range ? { allTime: { start: range.start, end: new Date(+range.end - 1) } } : salesRanges(now);
  const membership = { ...warehouseFilter(warehouseId), ...(agentId && { agentId }) };
  const scopeRelatedRecords = Boolean(warehouseId) || warehouseManagementEnabled();
  const activeAgentFilter = { status: "APPROVED", accessStatus: { $in: [null, "ACTIVE"] }, ...membership };
  // Store status is independent of the current manager's login status.
  const activeStoreCount = Agent.distinct("agentId", membership).then(ids =>
    Store.countDocuments({ status: "ACTIVE", ...assignmentFilter({ $in: ids }) }));
  const [collected, unverified, ordered, activeAgents, activeStores] = await Promise.all([
    Payment.aggregate([
      { $match: { ...COUNTS_AS_COLLECTED, createdAt: { $lte: now } } },
      { $set: { countedOn: COUNTED_ON } },
      { $lookup: { from: "orders", localField: "orderId", foreignField: "orderId", pipeline: [{ $match: membership }, { $project: { status: 1, createdAt: 1 } }], as: "order" } },
      { $unwind: "$order" },
      { $match: { "order.status": { $ne: "CANCELLED" } } },
      returnLookup(),
      // Only partial refunds need the original total collection as a denominator.
      { $lookup: { from: "payments", let: { id: "$orderId", refund: { $ifNull: [{ $arrayElemAt: ["$returned.refund.amount", 0] }, 0] } }, pipeline: [
        { $match: { $expr: { $and: [{ $gt: ["$$refund", 0] }, { $eq: ["$orderId", "$$id"] }] } } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ], as: "allPayments" } },
      { $set: { eligible: { $multiply: ["$amount", { $cond: [
        { $eq: [{ $size: "$returned" }, 0] }, 1,
        { $cond: [{ $gt: [{ $ifNull: [{ $arrayElemAt: ["$allPayments.total", 0] }, 0] }, 0] },
          { $max: [0, { $subtract: [1, { $divide: [{ $ifNull: [{ $arrayElemAt: ["$returned.refund.amount", 0] }, 0] }, { $arrayElemAt: ["$allPayments.total", 0] }] }] }] }, 0] },
      ] }] } } },
      { $facet: rangeFacet(ranges, "countedOn", ({ start }) => ({
        collected: { $sum: "$eligible" },
        earlierCollections: { $sum: { $cond: [{ $lt: ["$order.createdAt", start] }, "$eligible", 0] } },
      })) },
    ]),
    Payment.aggregate([
      { $match: { "verification.status": { $in: ["PENDING", "REJECTED"] }, createdAt: { $lte: now } } },
      { $lookup: { from: "orders", localField: "orderId", foreignField: "orderId", pipeline: [{ $project: { warehouseId: 1, agentId: 1 } }], as: "order" } },
      { $unwind: { path: "$order", preserveNullAndEmptyArrays: !scopeRelatedRecords } },
      { $match: { "order.warehouseId": warehouseId, ...(agentId && { "order.agentId": agentId }) } },
      { $facet: rangeFacet(ranges, "createdAt", {
        awaitingVerification: { $sum: { $cond: [{ $eq: ["$verification.status", "PENDING"] }, "$amount", 0] } },
        rejected: { $sum: { $cond: [{ $eq: ["$verification.status", "REJECTED"] }, "$amount", 0] } },
      }) },
    ]),
    Order.aggregate([
      { $match: { ...membership, createdAt: { $lte: now } } }, returnLookup(),
      { $set: { eligible: { $and: [
        { $ne: ["$status", "CANCELLED"] },
        { $or: [{ $eq: [{ $size: "$returned" }, 0] }, { $gt: [{ $ifNull: [{ $arrayElemAt: ["$returned.refund.amount", 0] }, 0] }, 0] }] },
      ] } } },
      { $set: { excludedReturn: { $and: [{ $not: ["$eligible"] }, { $ne: ["$status", "CANCELLED"] }] } } },
      { $facet: rangeFacet(ranges, "createdAt", {
        ordersPlaced: { $sum: 1 },
        eligibleOrders: { $sum: { $cond: ["$eligible", 1, 0] } },
        // Gross activity and Payment Info retain these non-cancelled orders.
        // Only the existing full-return rule excludes them from sales.
        returnedOrderValue: { $sum: { $cond: ["$excludedReturn", "$totalAmount", 0] } },
        returnedDues: { $sum: { $cond: ["$excludedReturn", "$dueAmount", 0] } },
        recordedPayments: { $sum: { $cond: ["$eligible", "$paidAmount", 0] } },
        orderValue: { $sum: { $cond: ["$eligible", "$totalAmount", 0] } },
        outstanding: { $sum: { $cond: ["$eligible", "$dueAmount", 0] } },
      }) },
    ]),
    Agent.countDocuments(activeAgentFilter),
    activeStoreCount,
  ]);
  const periods = Object.fromEntries(Object.entries(ranges).map(([key, range]) => {
    const rows = { ...(ordered[0]?.[key]?.[0] || {}), ...(unverified[0]?.[key]?.[0] || {}), ...(collected[0]?.[key]?.[0] || {}) };
    return [key, { from: range.start, to: range.end, ordersPlaced: rows.ordersPlaced || 0,
      ...Object.fromEntries(["eligibleOrders", "recordedPayments", "earlierCollections", "returnedOrderValue", "returnedDues",
        "collected", "orderValue", "outstanding", "awaitingVerification", "rejected"].map((field) => [field, round(rows[field])])) }];
  }));
  return { ...periods, activeAgents, activeStores, timezone: "Asia/Kolkata", weekStartsOn: "MONDAY", generatedAt: now };
};
