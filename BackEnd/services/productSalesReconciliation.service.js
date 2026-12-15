import Order from "../models/Order.js";
import Payment from "../models/Payment.js";
import Return from "../models/Return.js";
import OrderModification from "../models/OrderModification.js";
import { APPROVED, PENDING, REJECTED } from "../utils/paymentVerification.js";
import { addQuantity, quantityBreakdown } from "./salesQuantity.service.js";

const physicalStatuses = ["PICKED_UP", "RECEIVED_AT_WAREHOUSE", "COMPLETED", "REFUND_PROCESSED"];
const completedStatuses = ["COMPLETED", "REFUND_PROCESSED"];
const receivedStatuses = ["RECEIVED_AT_WAREHOUSE", ...completedStatuses];
const time = value => {
  const stamp = value == null ? NaN : new Date(value).getTime();
  return Number.isFinite(stamp) ? stamp : Infinity;
};
const cents = value => Math.max(0, Math.round((Number(value) || 0) * 100));
const minTime = (...values) => Math.min(...values.map(time));
const statusTime = (row, statuses) => Math.min(...(row.statusHistory || []).filter(entry => statuses.includes(entry.status)).map(entry => time(entry.changedAt)));

function datedStatus(row, statuses, ...dates) {
  const recorded = Math.min(minTime(...dates), statusTime(row, statuses));
  if (Number.isFinite(recorded)) return recorded;
  return statuses.includes(row.status) ? time(row.updatedAt ?? row.createdAt) : Infinity;
}

function receiptStatus(receipt, cutoff) {
  const record = receipt.verification;
  if (!record) return APPROVED;
  let state = PENDING, latest = -Infinity;
  for (const entry of record.history || []) {
    const at = time(entry.at);
    if (at >= latest && at < cutoff) { state = entry.status; latest = at; }
  }
  if (record.status === APPROVED || record.status === REJECTED) {
    // countedAt may be backdated for monthly incentives. Prefer the real decision.
    const hasDecision = record.history?.some(entry => entry.status === record.status && Number.isFinite(time(entry.at)));
    const at = time(record.decidedAt ?? (hasDecision ? null : receipt.updatedAt));
    if (at >= latest && at < cutoff) state = record.status;
  }
  return state;
}

// Cumulative rounding distributes every paise and produces the same product
// shares when the report is drilled down as when all products are selected.
function apportion(amount, weights) {
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (!total) return weights.map((_, index) => index === 0 ? amount : 0);
  let running = 0, assigned = 0;
  return weights.map(value => {
    running += value;
    const next = Math.round(amount * (running / total));
    const portion = next - assigned;
    assigned = next;
    return portion;
  });
}

function orderLines(order) {
  const snapshot = order.amendments?.[0]?.before;
  const lines = snapshot?.products ?? order.products ?? [];
  const gross = cents(snapshot?.totalAmount ?? order.totalAmount ?? lines.reduce((sum, line) => sum + (line.totalPrice || 0), 0));
  const rows = lines.length ? lines : [{ quantity: 0 }];
  const values = apportion(gross, rows.map(line => cents(line.totalPrice)));
  return rows.map((line, index) => ({ line, gross: values[index], quantity: line.quantity || 0, atDoor: 0, returned: 0,
    credit: 0, handoverCredit: 0, refund: 0 }));
}

function applyReturns(order, lines, deliveredOn, cutoff) {
  const byId = new Map(lines.flatMap((row, index) => row.line._id ? [[String(row.line._id), index]] : []));
  for (const entry of order.returns) {
    if (datedStatus(entry, ["CANCELLED"], entry.cancellation?.cancelledAt) < cutoff) continue;
    const receivedAt = datedStatus(entry, receivedStatuses);
    const collectedAt = datedStatus(entry, physicalStatuses, entry.pickup?.pickedUpAt);
    const atDoor = deliveredOn < cutoff && (entry.source === "AT_DELIVERY" || collectedAt <= deliveredOn);
    const completed = datedStatus(entry, completedStatuses) < cutoff;
    const refundDate = datedStatus(entry, ["REFUND_PROCESSED"], entry.refund?.processedAt);
    const refund = refundDate < cutoff ? cents(entry.refund?.amount) : 0;
    const legacyFull = entry.accountingPolicy !== "OFFICE_REVIEW" && !cents(entry.refund?.amount) && receivedAt < cutoff;
    const quantities = lines.map(row => entry.items?.length || entry.accountingPolicy === "OFFICE_REVIEW" ? 0 : row.quantity);
    for (const item of entry.items || []) {
      const index = byId.get(String(item.orderLineId)) ?? item.lineIndex;
      if (lines[index]) quantities[index] += item.quantity || 0;
    }
    const returnedValues = quantities.map((quantity, index) => lines[index].quantity > 0
      ? lines[index].gross * Math.min(1, quantity / lines[index].quantity) : 0);
    const shares = apportion(refund, returnedValues.some(Boolean) ? returnedValues : lines.map(row => row.gross));
    lines.forEach((row, index) => {
      if (atDoor) row.atDoor += quantities[index];
      else if (completed && deliveredOn < cutoff) row.returned += quantities[index];
      const credit = (legacyFull ? Math.round(returnedValues[index]) : 0) + shares[index];
      row.credit += credit;
      if (atDoor) row.handoverCredit += credit;
      if (["CASH", "ONLINE"].includes(entry.refund?.method)) row.refund += shares[index];
    });
  }
}

const amendmentsAt = cutoff => ({ $lookup: { from: OrderModification.collection.name, localField: "orderId", foreignField: "orderId",
  pipeline: [{ $match: { createdAt: { $gte: cutoff } } }, { $sort: { revision: 1 } }, { $limit: 1 }, { $project: { _id: 0, before: 1 } }], as: "amendments" } });
const receiptFields = { amount: 1, createdAt: 1, updatedAt: 1, "verification.status": 1, "verification.decidedAt": 1,
  "verification.history.status": 1, "verification.history.at": 1 };
const matchesProduct = (line, wanted) => !wanted || String(line.productId) === wanted;

async function earlierReceipts({ from, cutoff, scope, wanted }) {
  let total = 0;
  // Start with the receipts in the period, rather than scanning every older order.
  const cursor = Payment.aggregate([
    { $match: { createdAt: { $gte: from, $lt: cutoff } } },
    { $project: { ...receiptFields, orderId: 1 } },
    { $lookup: { from: Order.collection.name, localField: "orderId", foreignField: "orderId", pipeline: [
      { $match: { ...scope, createdAt: { $lt: from } } },
      { $project: { _id: 0, orderId: 1, createdAt: 1, updatedAt: 1, status: 1, cancellation: 1, statusHistory: 1,
        ...(wanted && { products: 1, totalAmount: 1 }) } },
      ...(wanted ? [amendmentsAt(cutoff)] : []),
    ], as: "order" } },
    { $unwind: "$order" },
  ]).cursor({ batchSize: 100 });
  try {
    for await (const receipt of cursor) {
      const { order } = receipt;
      if (receiptStatus(receipt, cutoff) !== APPROVED || datedStatus(order, ["CANCELLED"], order.cancellation?.cancelledAt) < cutoff) continue;
      const amount = cents(receipt.amount);
      if (!wanted) total += amount;
      else {
        const rows = orderLines(order);
        const shares = apportion(amount, rows.map(row => row.gross));
        rows.forEach(({ line }, index) => { if (matchesProduct(line, wanted)) total += shares[index]; });
      }
    }
  } finally { await cursor.close(); }
  return total;
}

function chargeLine(row, delivered) {
  const { gross, quantity } = row;
  const handoverQuantity = delivered ? Math.min(quantity, row.atDoor) : 0;
  const deliveredQuantity = delivered ? quantity - handoverQuantity : 0;
  const rejectedValue = quantity > 0 ? Math.round(gross * handoverQuantity / quantity) : 0;
  const deliveredValue = delivered ? gross - rejectedValue : 0;
  const credit = Math.min(gross, row.credit);
  const handoverCredit = Math.min(rejectedValue, row.handoverCredit, credit);
  const deliveredCredit = Math.min(deliveredValue, credit - handoverCredit);
  return { ...row, handoverQuantity, deliveredQuantity, rejectedValue, deliveredValue, credit,
    deliveredCharge: deliveredValue - deliveredCredit,
    pendingCharge: delivered ? 0 : gross - credit,
    returnReviewCharge: delivered ? rejectedValue - (credit - deliveredCredit) : 0 };
}

function allocateReceipts(lines, amounts) {
  const refundTotal = lines.reduce((sum, row) => sum + row.refund, 0);
  const netFunds = amounts.verified + amounts.previous + amounts.pending - refundTotal;
  let remaining = Math.max(0, netFunds);
  // Collections belong to the whole order. Settle its delivered value first,
  // then pending deliveries and returns awaiting office review.
  const applied = ["deliveredCharge", "pendingCharge", "returnReviewCharge"].map(key => {
    const weights = lines.map(row => row[key]);
    const amount = Math.min(remaining, weights.reduce((sum, value) => sum + value, 0));
    remaining -= amount;
    return apportion(amount, weights);
  });
  const excess = apportion(remaining, lines.map(row => row.gross));
  const unfundedRefunds = apportion(Math.max(0, -netFunds), lines.map(row => row.refund));
  const budgets = lines.map((row, index) => row.refund - unfundedRefunds[index] + excess[index] +
    applied.reduce((sum, portions) => sum + portions[index], 0));
  const verified = apportion(amounts.verified, budgets);
  const previous = apportion(amounts.previous, budgets.map((value, index) => value - verified[index]));
  return lines.map((_, index) => ({ verified: verified[index], previous: previous[index], pending: budgets[index] - verified[index] - previous[index],
    appliedDelivered: applied[0][index], appliedPending: applied[1][index], appliedReturn: applied[2][index], excess: excess[index], unfunded: unfundedRefunds[index] }));
}

function applyLine(row, paid, delivered, totals, units, pendingUnits) {
  const { line, gross, quantity, refund, handoverQuantity, deliveredQuantity, rejectedValue, deliveredValue, credit } = row;
  totals.orderValue += gross;
  totals.delivered += deliveredValue;
  totals.undelivered += delivered ? 0 : gross;
  totals.handoverReturns += rejectedValue;
  totals.credits += credit;
  totals.refundsPaid += refund;
  totals.collected += paid.verified;
  totals.prePeriodCollections += paid.previous;
  totals.pendingVerification += paid.pending;
  totals.deliveredBalance += row.deliveredCharge - paid.appliedDelivered;
  totals.pendingBalance += row.pendingCharge - paid.appliedPending;
  totals.pendingAdvances += paid.appliedPending;
  totals.returnReviewBalance += row.returnReviewCharge - paid.appliedReturn;
  totals.excessCollections += paid.excess;
  totals.unfundedRefunds += paid.unfunded;
  if (quantity > 0) {
    addQuantity(units, line, quantity, deliveredQuantity, Math.min(deliveredQuantity, row.returned), handoverQuantity);
    if (!delivered) addQuantity(pendingUnits, line, quantity, 0, 0);
  }
}

export async function productSalesReconciliation({ from, to, scope, wanted, now = new Date() }) {
  const cutoff = new Date(Math.min(+now, +to));
  const totals = { orderValue: 0, delivered: 0, undelivered: 0, handoverReturns: 0, credits: 0, refundsPaid: 0,
    collected: 0, prePeriodCollections: 0, pendingVerification: 0, deliveredBalance: 0, pendingBalance: 0, pendingAdvances: 0,
    returnReviewBalance: 0, excessCollections: 0, unfundedRefunds: 0, legacyStatusOrders: 0, orders: 0 };
  const units = new Map(), pendingUnits = new Map();
  const earlier = earlierReceipts({ from, cutoff, scope, wanted }).then(value => ({ value }), error => ({ error }));
  const cursor = Order.aggregate([
    { $match: { ...scope, createdAt: { $gte: from, $lt: cutoff } } },
    { $project: { _id: 0, orderId: 1, status: 1, createdAt: 1, updatedAt: 1, totalAmount: 1, products: 1,
      "delivery.deliveredAt": 1, "cancellation.cancelledAt": 1, "statusHistory.status": 1, "statusHistory.changedAt": 1 } },
    amendmentsAt(cutoff),
    { $lookup: { from: Payment.collection.name, localField: "orderId", foreignField: "orderId",
      pipeline: [{ $match: { createdAt: { $lt: cutoff } } }, { $project: receiptFields }], as: "receipts" } },
    { $lookup: { from: Return.collection.name, localField: "orderId", foreignField: "orderId",
      pipeline: [{ $match: { createdAt: { $lt: cutoff } } }, { $project: { items: 1, status: 1, statusHistory: 1, source: 1,
        accountingPolicy: 1, pickup: 1, refund: 1, cancellation: 1, createdAt: 1, updatedAt: 1 } }], as: "returns" } },
  ]).cursor({ batchSize: 100 });
  try {
    for await (const order of cursor) {
      if (datedStatus(order, ["CANCELLED"], order.cancellation?.cancelledAt) < cutoff) continue;
      const lines = orderLines(order);
      if (!lines.some(row => matchesProduct(row.line, wanted))) continue;
      totals.orders++;
      const deliveredOn = datedStatus(order, ["DELIVERED"], order.delivery?.deliveredAt);
      if ((order.status === "DELIVERED" && !Number.isFinite(Math.min(time(order.delivery?.deliveredAt), statusTime(order, ["DELIVERED"])))) ||
        (order.status === "CANCELLED" && !Number.isFinite(Math.min(time(order.cancellation?.cancelledAt), statusTime(order, ["CANCELLED"]))))) totals.legacyStatusOrders++;
      applyReturns(order, lines, deliveredOn, cutoff);
      const amounts = { verified: 0, previous: 0, pending: 0 };
      for (const receipt of order.receipts) {
        const status = receiptStatus(receipt, cutoff);
        if (status === APPROVED) amounts[receipt.createdAt < from ? "previous" : "verified"] += cents(receipt.amount);
        if (status === PENDING) amounts.pending += cents(receipt.amount);
      }
      const delivered = deliveredOn < cutoff;
      const charged = lines.map(row => chargeLine(row, delivered));
      const shares = allocateReceipts(charged, amounts);
      charged.forEach((row, index) => {
        if (matchesProduct(row.line, wanted)) applyLine(row, shares[index], delivered, totals, units, pendingUnits);
      });
    }
  } finally { await cursor.close(); }
  const earlierResult = await earlier;
  if (earlierResult.error) throw earlierResult.error;
  totals.earlierDues = earlierResult.value;

  const { orders, legacyStatusOrders, ...money } = totals;
  const netOrderValue = money.orderValue - money.credits;
  return { version: 2, cutoff, orders, legacyStatusOrders, ...Object.fromEntries(Object.entries({ ...money, netOrderValue,
    totalVerifiedCollected: money.collected + money.earlierDues }).map(([key, value]) => [key, value / 100])),
    quantitiesByUnit: quantityBreakdown(units), pendingUnits: quantityBreakdown(pendingUnits) };
}
