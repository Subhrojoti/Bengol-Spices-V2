import Order from "../models/Order.js";
import Return from "../models/Return.js";

const completedReturns = ["COMPLETED", "REFUND_PROCESSED"];
const physicalReturns = ["PICKED_UP", "RECEIVED_AT_WAREHOUSE", ...completedReturns];
const positiveQuantity = value => Number.isFinite(value) && value > 0 ? value : 0;
const timeOf = value => {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? time : Infinity;
};
const firstStatusAt = (history, statuses) => (history || []).reduce((first, entry) => {
  const time = timeOf(entry.changedAt);
  return statuses.includes(entry.status) && Number.isFinite(time) ? Math.min(first, time) : first;
}, Infinity);

function deliveredLines(order) {
  const lines = order.products || [];
  const deliveryTime = Math.min(timeOf(order.deliveredAt), firstStatusAt(order.statusHistory, ["DELIVERED"]));
  const byId = new Map(lines.flatMap((line, index) => line._id ? [[String(line._id), index]] : []));
  const beforeDelivery = new Map(), afterDelivery = new Map();
  for (const entry of order.physicalReturns || []) {
    const handledAt = Math.min(timeOf(entry.pickedUpAt), firstStatusAt(entry.statusHistory, physicalReturns));
    const atHandover = entry.source === "AT_DELIVERY" || (Number.isFinite(handledAt) && handledAt <= deliveryTime && Number.isFinite(deliveryTime));
    if (!atHandover && !completedReturns.includes(entry.status)) continue;
    const quantities = atHandover ? beforeDelivery : afterDelivery;
    // A legacy full return has no line selections. A modern return with
    // missing selections cannot establish how much of an order came back.
    const items = entry.items?.length ? entry.items
      : entry.accountingPolicy === "OFFICE_REVIEW" ? [] : lines.map((line, lineIndex) => ({ lineIndex, quantity: line.quantity }));
    for (const item of items) {
      const index = item.orderLineId ? byId.get(String(item.orderLineId)) : item.lineIndex;
      if (!Number.isInteger(index) || !lines[index]) continue;
      const quantity = positiveQuantity(item.quantity);
      quantities.set(index, (quantities.get(index) || 0) + quantity);
    }
  }
  return lines.map((line, index) => {
    const gross = Math.max(0, positiveQuantity(line.quantity) - (beforeDelivery.get(index) || 0));
    return { gross, returned: Math.min(gross, afterDelivery.get(index) || 0) };
  });
}

export function addQuantity(byUnit, line, soldQuantity, deliveredQuantity, returnedQuantity, handoverQuantity = 0) {
  const uom = typeof line.uom === "string" ? line.uom.trim().toLowerCase() : "";
  const packetsPerChain = uom === "chain" && Number.isSafeInteger(line.packetsPerChain) && line.packetsPerChain > 0 ? line.packetsPerChain : null;
  const key = JSON.stringify([uom, packetsPerChain]);
  const row = byUnit.get(key) || { uom, packetsPerChain, soldQuantity: 0, deliveredQuantity: 0, returnedQuantity: 0, netDeliveredQuantity: 0 };
  row.soldQuantity += soldQuantity;
  row.deliveredQuantity += deliveredQuantity;
  row.returnedQuantity += returnedQuantity + handoverQuantity;
  row.netDeliveredQuantity += deliveredQuantity - returnedQuantity;
  byUnit.set(key, row);
}

const forKey = (map, key) => {
  if (!map.has(key)) map.set(key, new Map());
  return map.get(key);
};

export const quantityBreakdown = buckets => [...(buckets?.values() || [])]
  .sort((a, b) => a.uom.localeCompare(b.uom) || (a.packetsPerChain || 0) - (b.packetsPerChain || 0));

// Read one placement-scoped order at a time. No event or status history
// unwind means reassignment and repeated attempts cannot multiply a line.
export async function salesQuantityReport({ population, goneBack, period, wanted, withAgents }) {
  const products = new Map(), trend = new Map(), agents = new Map(), totals = new Map(), productNames = new Map();
  const cursor = Order.aggregate([
    { $match: population },
    { $project: { _id: 0, orderId: 1, agentId: 1, status: 1, deliveredAt: "$delivery.deliveredAt", "statusHistory.status": 1, "statusHistory.changedAt": 1, period,
      "products._id": 1, "products.productId": 1, "products.name": 1, "products.quantity": 1,
      "products.uom": 1, "products.packetsPerChain": 1 } },
    { $lookup: { from: Return.collection.name, localField: "orderId", foreignField: "orderId", let: { delivered: { $eq: ["$status", "DELIVERED"] } },
      pipeline: [
        { $match: { status: { $in: physicalReturns }, $expr: "$$delivered" } },
        { $project: { _id: 0, status: 1, source: 1, accountingPolicy: 1, "items.lineIndex": 1, "items.orderLineId": 1, "items.quantity": 1,
          pickedUpAt: "$pickup.pickedUpAt", "statusHistory.status": 1, "statusHistory.changedAt": 1 } },
      ], as: "physicalReturns" } },
  ]).cursor({ batchSize: 100 });
  try {
    for await (const order of cursor) {
      const delivered = order.status === "DELIVERED" ? deliveredLines(order) : [];
      for (const [index, line] of (order.products || []).entries()) {
        const key = line.productId ? String(line.productId) : line.name;
        if (!key) continue;
        const sold = goneBack.has(order.orderId) ? 0 : positiveQuantity(line.quantity);
        const { gross = 0, returned = 0 } = delivered[index] || {};
        if (sold === 0 && gross === 0) continue;
        productNames.set(key, line.name || key);
        addQuantity(forKey(products, key), line, sold, gross, returned);
        if (wanted && wanted !== key) continue;
        addQuantity(totals, line, sold, gross, returned);
        addQuantity(forKey(trend, order.period), line, sold, gross, returned);
        if (withAgents && order.agentId) addQuantity(forKey(agents, order.agentId), line, sold, gross, returned);
      }
    }
  } finally {
    await cursor.close();
  }
  return { totals, products, productNames, trend, agents };
}
