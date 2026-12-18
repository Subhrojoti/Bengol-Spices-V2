import Order from "../models/Order.js";
import Return from "../models/Return.js";
import Payment from "../models/Payment.js";
import GatewayPayment from "../models/GatewayPayment.js";
import Store from "../models/store.js";
import WarehouseMembership from "../models/WarehouseMembership.js";
import { assignmentFilter } from "./storeAccess.service.js";

const unresolved = ["QR_OPEN", "PROCESSING", "FAILED", "REFUND_FAILED"];
const open = ["PLACED", "CONFIRMED", "ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"];
const returnsOpen = ["INITIATED", "PICKUP_ASSIGNED", "PICKED_UP", "RECEIVED_AT_WAREHOUSE"];
export const unresolvedGateway = { $in: unresolved };

// Account management can flag unresolved work without disclosing records
// from workspaces where the reviewer has no operational access.
export async function visibleRemovalReview(result, user) {
  if (user.role === "ADMIN") return result;
  const review = result.work || result;
  const linkedIds = [...new Set([review.cash, review.payments, review.returns]
    .flatMap(group => group.rows.map(row => row.orderId)).filter(Boolean))];
  const linked = linkedIds.length ? await Order.find({ orderId: { $in: linkedIds } }).select("orderId warehouseId").lean() : [];
  const scopes = new Map(linked.map(order => [order.orderId, order.warehouseId]));
  const memberships = await WarehouseMembership.find({ employee: user.id, active: true }).select("warehouseId permissions").lean();
  const permissions = new Map(memberships.map(row => [row.warehouseId, row.permissions]));
  const visible = (row, permission) => {
    const warehouse = row.warehouseId || scopes.get(row.orderId);
    return !warehouse || permissions.get(warehouse)?.[permission] === true;
  };
  for (const [key, permission] of Object.entries({ orders: "canGetAllOrders", returns: "canAssignReturn", cash: "canVerifyPayments", payments: "canSeePaymentInfo" })) {
    const group = review[key];
    const rows = group.rows.filter(row => visible(row, permission));
    if (rows.length !== group.rows.length) review.restricted = true;
    group.rows = rows;
  }
  for (const order of review.orders.rows) {
    if (order.warehouseId) order.canUnassign = order.canUnassign !== false && visible(order, "canAssignDelivery");
    if (order.unassignBlocker && !visible(order, "canSeePaymentInfo")) {
      order.unassignBlocker = "Ask Admin to review this order before unassigning.";
    }
  }
  if (Array.isArray(result.orders)) {
    if (result.orders.some(order => order.warehouseId)) {
      result.allowed = false;
      delete result.confirmationToken;
      result.blockers.push("Ask Admin to review linked team or warehouse history before full cleanup.");
    }
    result.orders = result.orders.filter(row => visible(row, "canGetAllOrders"));
  }
  return result;
}

export async function staffRemovalReview(role, id, { includeStores = false, session = null } = {}) {
  const partner = role === "DELIVERY_PARTNER";
  const owner = { agentId: id };
  const collector = { "collectedBy.id": id, "collectedBy.role": role };
  const orderScope = partner ? { "delivery.partnerId": id } : owner;
  const returnScope = partner ? { "pickup.partnerId": id } : { $or: [owner, { "initiatedBy.id": id, "initiatedBy.role": role }] };
  const paymentScope = partner ? collector : { $or: [owner, collector] };
  const query = async (model, filter, fields) => {
    const rows = await model.find(filter).select(fields).sort({ _id: 1 }).limit(51).session(session).lean();
    return { rows: rows.slice(0, 50), more: rows.length > 50 };
  };
  // Run in order when used inside the account-change transaction.
  const orders = await query(Order, { ...orderScope, status: { $in: open } }, "orderId status warehouseId deliveryAddress.storeName");
  const returns = await query(Return, { ...returnScope, status: { $in: returnsOpen } }, "returnId orderId status");
  const cash = await query(Payment, { ...paymentScope, "verification.status": "PENDING" }, "orderId verification.status");
  const payments = await query(GatewayPayment, { ...paymentScope, status: unresolvedGateway }, "orderId key status");
  if (partner && payments.rows.length && orders.rows.length) {
    const blockedIds = payments.more
      ? await GatewayPayment.distinct("orderId", { ...collector, status: unresolvedGateway, orderId: { $in: orders.rows.map(row => row.orderId) } }).session(session)
      : payments.rows.map(row => row.orderId);
    for (const order of orders.rows) {
      if (blockedIds.includes(order.orderId)) {
        order.canUnassign = false;
        order.unassignBlocker = "Resolve this partner's open payment or QR before unassigning.";
      }
    }
  }
  const stores = !partner && includeStores
    ? await query(Store, { ...assignmentFilter(id), status: "ACTIVE" }, "consumerId storeName")
    : { rows: [], more: false };
  return { allowed: ![orders, returns, cash, payments, stores].some(group => group.rows.length), orders, returns, cash, payments, stores };
}

export function removalBlockers(review) {
  return [
    review.orders.rows.length && "Resolve the open orders listed in the checklist.",
    review.returns.rows.length && "Resolve the open returns or pickups listed in the checklist.",
    review.cash.rows.length && "Review cash awaiting verification.",
    review.payments.rows.length && "Resolve the listed online payments or open QR codes.",
    review.stores.rows.length && "Transfer or archive this agent's active stores first.",
  ].filter(Boolean);
}
