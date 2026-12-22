import mongoose from "mongoose";
import Invoice from "../models/Invoice.js";
import { dayRange, isDateKey } from "../utils/salesTarget.js";
import { orderDateFilter } from "../utils/orderReportDates.js";
import { invoiceAdjustment, invoiceInclusiveRate } from "../utils/invoiceAmounts.js";
import { isTeam, partnerWorkScope, teamHistoryView, validateTeamAgentFilters } from "./teamScope.service.js";
import { teamAgentId } from "./teamFilters.service.js";

export async function billHistoryAgent(req) {
  if (!teamHistoryView(req.warehouseScope, req.query.billView)) return null;
  const agentId = await teamAgentId(req.warehouseScope.warehouseId, req.query.agentId);
  if (!agentId) bad("Select a current team member to include earlier bills.");
  return agentId;
}

const bad = message => { throw Object.assign(new Error(message), { status: 400 }); };
const text = (query, key, max = 100) => {
  if (query[key] === undefined) return "";
  if (typeof query[key] !== "string" || query[key].length > max) bad(`Invalid ${key}`);
  return query[key].trim();
};
const integer = (query, key, fallback, max) => {
  const value = text(query, key, 8);
  if (!value) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) bad(`Invalid ${key}`);
  return Number(value);
};
const literal = value => new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

export const MAX_SELECTED_INVOICES = 3000;
const voidInvoiceStatus = /^(?:CANCELLED|CANCELED|VOID|VOIDED)$/i;
const orderStatuses = ["PLACED", "CONFIRMED", "ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];
const eligibleOrder = [
  { $in: [{ $ifNull: ["$order.status", ""] }, orderStatuses] },
  { $not: [{ $regexMatch: { input: { $convert: { input: "$status", to: "string", onError: "", onNull: "" } }, regex: voidInvoiceStatus } }] },
];
// Incomplete snapshots are kept in history, with an explanation if a bulk
// export encounters one. They cannot be deliberately selected for download.
const selectableBill = { $and: [...eligibleOrder,
  { $eq: [{ $type: "$invoiceNumber" }, "string"] },
  { $regexMatch: { input: { $convert: { input: "$invoiceNumber", to: "string", onError: "", onNull: "" } }, regex: /\S/ } },
  { $isNumber: "$totalAmount" },
  { $gt: [{ $size: { $cond: [{ $isArray: "$items" }, "$items", []] } }, 0] },
] };
export const bulkBillEligibility = { $match: { $expr: { $and: eligibleOrder } } };

export function selectedBillIds(input) {
  if (!Array.isArray(input) || !input.length || input.length > MAX_SELECTED_INVOICES ||
    input.some(value => typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value))) {
    bad(`Choose between 1 and ${MAX_SELECTED_INVOICES.toLocaleString("en-IN")} valid invoices.`);
  }
  return [...new Set(input.map(value => value.toLowerCase()))].map(value => new mongoose.Types.ObjectId(value));
}

export const billsPipeline = (query, warehouseId = null, roster = null, historyAgent = null) => {
  const q = text(query, "q"), agentId = text(query, "agentId"), consumerId = text(query, "consumerId");
  const from = text(query, "from", 10), to = text(query, "to", 10), basis = text(query, "dateBasis", 12) || "INVOICE";
  const balance = text(query, "balance", 8) || "ALL";
  const excludeDelivered = text(query, "excludeDelivered", 5);
  if (excludeDelivered && !["true", "false"].includes(excludeDelivered)) bad("Invalid delivery filter");
  if (!["INVOICE", "PLACED", "CONFIRMED", "DELIVERED"].includes(basis) || !["ALL", "DUE", "CLEAR"].includes(balance)) bad("Invalid bill filters");
  if ((from && !isDateKey(from)) || (to && !isDateKey(to)) || (from && to && from > to)) bad("Choose a valid date range");
  validateTeamAgentFilters(roster, agentId);
  const pipeline = [];
  if (basis === "INVOICE" && (from || to)) pipeline.push({ $match: { invoiceDate: { ...(from && { $gte: dayRange(from).start }), ...(to && { $lt: dayRange(to).end }) } } });
  const orderMatch = { ...(agentId && { agentId }), ...(consumerId && { consumerId }), ...(basis !== "INVOICE" ? orderDateFilter({ dateBasis: basis, from, to }) : {}) };
  pipeline.push({ $lookup: { from: "orders", localField: "orderId", foreignField: "orderId", as: "order", pipeline: [{ $match: orderMatch }] } },
    { $unwind: { path: "$order", preserveNullAndEmptyArrays: !warehouseId && !agentId && !consumerId && basis === "INVOICE" } },
    { $match: historyAgent ? { "order.agentId": historyAgent, "order.warehouseId": partnerWorkScope(warehouseId).warehouseId }
      : { "order.warehouseId": warehouseId } },
    ...(excludeDelivered === "true" ? [{ $match: { "order.status": { $ne: "DELIVERED" } } }] : []),
    ...(isTeam(warehouseId) ? [{ $match: { "order.status": { $nin: ["PLACED", "CANCELLED"] } } }] : []),
    // Never expose a pre-confirmation draft as an issued bill, including an
    // inconsistent legacy import carrying the new explicit draft marker.
    { $match: { $or: [{ "order.invoicePolicy": { $ne: "ON_CONFIRMATION" } }, { "order.statusHistory.status": "CONFIRMED" }] } },
    { $set: { billAmount: { $ifNull: ["$totalAmount", 0] },
      recordedPaid: { $ifNull: ["$order.paidAmount", { $ifNull: ["$paidAmount", 0] }] },
      remaining: { $cond: [{ $eq: ["$order.status", "CANCELLED"] }, 0, { $max: [0, { $ifNull: ["$order.dueAmount", { $ifNull: ["$dueAmount", 0] }] }] }] } } });
  if (balance !== "ALL") pipeline.push({ $match: { remaining: balance === "DUE" ? { $gt: 0 } : 0 } });
  if (q) {
    const pattern = literal(q);
    const search = ["invoiceNumber", "orderId", "buyer.name", "order.consumerId", "order.deliveryAddress.storeName"].map(key => ({ [key]: pattern }));
    if (roster) {
      const matches = roster.filter(agent => pattern.test(agent.name) || pattern.test(agent.agentId)).map(agent => agent.agentId);
      if (matches.length) search.push({ "order.agentId": { $in: matches } });
    } else search.push({ "order.agentId": pattern });
    pipeline.push({ $match: { $or: search } });
  }
  return pipeline;
};
const publicBill = row => ({
  id: String(row._id), invoiceNumber: row.invoiceNumber || row.orderId, orderId: row.orderId,
  consumerId: row.order?.consumerId || "", agentId: row.order?.agentId || "", agentName: row.agent?.name || row.order?.agentId || "Not recorded",
  storeName: row.buyer?.name || row.order?.deliveryAddress?.storeName || "Not recorded",
  invoiceDate: row.invoiceDate || row.createdAt, orderDate: row.order?.createdAt || null, dueDate: row.order?.dueDate || row.dueDate || null,
  status: row.order?.status || "NOT_RECORDED", billAmount: row.billAmount, paidAmount: row.recordedPaid, dueAmount: row.remaining,
  ...(row.downloadEligible !== undefined && { downloadEligible: row.downloadEligible }),
});
export const listBills = async (query, warehouseId, roster, historyAgent) => {
  const pipeline = billsPipeline(query, warehouseId, roster, historyAgent), wanted = integer(query, "page", 1, 1000000), pageSize = integer(query, "pageSize", 25, 50);
  const fields = { $project: { invoiceNumber: 1, orderId: 1, "buyer.name": 1, invoiceDate: 1, createdAt: 1, dueDate: 1, billAmount: 1, recordedPaid: 1, remaining: 1, downloadEligible: 1, "order.consumerId": 1, "order.agentId": 1, "order.deliveryAddress.storeName": 1, "order.createdAt": 1, "order.dueDate": 1, "order.status": 1 } };
  const pageStages = page => [
    { $sort: { invoiceDate: -1, _id: -1 } }, { $skip: (page - 1) * pageSize }, { $limit: pageSize },
    { $lookup: { from: "agents", localField: "order.agentId", foreignField: "agentId", as: "agent", pipeline: [{ $project: { name: 1 } }] } },
    { $set: { agent: { $first: "$agent" } } },
  ];
  const stages = [...pipeline, { $set: { downloadEligible: selectableBill } }, fields];
  const [result] = await Invoice.aggregate([...stages, { $facet: {
    totals: [{ $group: { _id: null, total: { $sum: 1 }, eligibleTotal: { $sum: { $cond: ["$downloadEligible", 1, 0] } }, billAmount: { $sum: "$billAmount" }, dueAmount: { $sum: "$remaining" } } }],
    rows: pageStages(wanted),
  } }]);
  const [summary = { total: 0, billAmount: 0, dueAmount: 0 }] = result.totals;
  const pages = Math.max(1, Math.ceil(summary.total / pageSize)), page = Math.min(wanted, pages);
  // A saved URL may point to a page that disappeared after the filters or data changed.
  const rows = page === wanted || !summary.total
    ? result.rows
    : await Invoice.aggregate([...stages, ...pageStages(page)]);
  return { success: true, bills: rows.map(publicBill), total: summary.total, eligibleTotal: summary.eligibleTotal || 0, page, pages, pageSize,
    summary: { billAmount: Math.round(summary.billAmount * 100) / 100, dueAmount: Math.round(summary.dueAmount * 100) / 100 } };
};

export async function listSelectableBillIds(query, warehouseId, roster, historyAgent) {
  const rows = await Invoice.aggregate([...billsPipeline(query, warehouseId, roster, historyAgent), { $match: { $expr: selectableBill } },
    { $project: { _id: 1 } }, { $limit: MAX_SELECTED_INVOICES + 1 }]);
  if (rows.length > MAX_SELECTED_INVOICES) bad(`More than ${MAX_SELECTED_INVOICES.toLocaleString("en-IN")} invoices match. Narrow the filters before selecting all.`);
  return { success: true, invoiceIds: rows.map(row => String(row._id)) };
}
export const billDetail = async (id, warehouseId, historyAgent) => {
  if (!mongoose.isValidObjectId(id)) bad("Invalid bill ID");
  const [row] = await Invoice.aggregate([{ $match: { _id: new mongoose.Types.ObjectId(id) } }, ...billsPipeline({}, warehouseId, null, historyAgent)]);
  if (!row) throw Object.assign(new Error("Bill not found"), { status: 404 });
  const showInclusiveRates = row.showInclusiveRates === true;
  const items = (row.items || []).map(item => ({
    name: item.name, quantity: item.quantity, unitPrice: item.unitPrice, totalAmount: item.totalAmount,
    ...(showInclusiveRates && { inclusiveUnitPrice: invoiceInclusiveRate(item), uom: item.uom }),
  }));
  return { success: true, bill: {
    ...publicBill(row), items,
    ...(showInclusiveRates && { showInclusiveRates, adjustment: invoiceAdjustment(row) }),
  } };
};
