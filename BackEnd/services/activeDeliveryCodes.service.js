import { createHash, randomUUID } from "node:crypto";
import AdminAudit from "../models/AdminAudit.js";
import Agent from "../models/Agent.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import Order from "../models/Order.js";
import Store from "../models/store.js";
import { ACTIVE_ORDER_STATUSES, workspaceFilter } from "./orderWorkspace.service.js";
import { warehouseFilter } from "./warehouseAccess.service.js";

export const DELIVERY_CODE_LIMIT = 2500;
const eligibleStatus = { status: { $in: ACTIVE_ORDER_STATUSES } };
const sort = { $sort: { createdAt: -1, _id: -1 } };
const codeStore = (includeCode) => [
  { $lookup: {
    from: Store.collection.name, localField: "consumerId", foreignField: "consumerId", as: "codeStore",
    pipeline: [
      { $match: { deliveryCode: { $type: "string", $regex: "^[0-9]{6}\\z" } } },
      { $project: { storeName: 1, ...(includeCode && { deliveryCode: 1 }) } },
    ],
  } },
  { $unwind: "$codeStore" },
];

const matching = async (query, warehouseId, includeCode = false) => {
  const { filter, statusMatch, page, pageSize } = await workspaceFilter(query, warehouseId);
  return { page, pageSize, stages: [{ $match: { $and: [filter, statusMatch, eligibleStatus] } }, ...codeStore(includeCode)] };
};

const fields = (warehouseId, includeCode) => ({
  $project: { _id: 0, orderId: 1, consumerId: 1, agentId: 1, status: 1, phone: "$deliveryAddress.phone",
    site: "$deliveryAddress", partnerId: "$delivery.partnerId",
    storeName: warehouseId ? "$deliveryAddress.storeName" : "$codeStore.storeName",
    ...(includeCode && { deliveryCode: "$codeStore.deliveryCode" }) },
});

async function labelRows(rows) {
  if (!rows.length) return [];
  const [agents, partners] = await Promise.all([
    Agent.find({ agentId: { $in: [...new Set(rows.map(row => row.agentId).filter(Boolean))] } }).select("agentId name").lean(),
    DeliveryPartner.find({ _id: { $in: [...new Set(rows.map(row => String(row.partnerId)).filter(id => /^[0-9a-f]{24}$/i.test(id)))] } }).select("name").lean(),
  ]);
  const agentNames = new Map(agents.map(agent => [agent.agentId, agent.name]));
  const partnerNames = new Map(partners.map(partner => [String(partner._id), partner.name]));
  return rows.map(({ site, partnerId, ...row }) => ({
    ...row,
    storeName: row.storeName || site?.storeName || row.consumerId,
    address: [site?.street, site?.city, site?.state, site?.pincode].filter(Boolean).join(", "),
    agentName: agentNames.get(row.agentId) || row.agentId || "",
    partnerName: partnerNames.get(String(partnerId)) || "",
  }));
}

export async function listActiveDeliveryCodes(query, warehouseId = null) {
  const { stages, page: requested, pageSize } = await matching(query, warehouseId);
  const [count] = await Order.aggregate([...stages, { $count: "total" }]);
  const total = count?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize)), page = Math.min(requested, pages);
  const rows = total ? await Order.aggregate([...stages, sort, { $skip: (page - 1) * pageSize }, { $limit: pageSize }, fields(warehouseId, false)]).allowDiskUse(true) : [];
  return { success: true, orders: await labelRows(rows), total, page, pageSize, pages };
}

export async function readActiveOrderCode(orderId, warehouseId = null) {
  if (typeof orderId !== "string" || !orderId || orderId.length > 100) refuse(400, "Invalid order ID");
  const scope = { orderId, ...warehouseFilter(warehouseId) };
  const [row] = await Order.aggregate([{ $match: { ...scope, ...eligibleStatus } }, ...codeStore(true),
    { $project: { _id: 0, orderId: 1, consumerId: 1, deliveryCode: "$codeStore.deliveryCode" } }]);
  if (row) return row;
  const order = await Order.findOne(scope).select("status").lean();
  if (!order) refuse(404, "Order not found");
  if (!ACTIVE_ORDER_STATUSES.includes(order.status)) refuse(409, "This order is no longer active. Refresh the delivery-code list.");
  refuse(409, "This order has no eligible delivery code. Refresh the delivery-code list.");
}

export async function readFilteredDeliveryCodes(query, { warehouseId = null, includeCode, expectedCount, revealOnly }) {
  const { stages } = await matching(query, warehouseId, includeCode);
  const projection = revealOnly ? { $project: { _id: 0, orderId: 1, deliveryCode: "$codeStore.deliveryCode" } } : fields(warehouseId, includeCode);
  const rows = await Order.aggregate([...stages, sort, { $limit: DELIVERY_CODE_LIMIT + 1 }, projection])
    .allowDiskUse(true).option({ maxTimeMS: 30_000 });
  if (rows.length > DELIVERY_CODE_LIMIT) refuse(422, `Narrow your filters to ${DELIVERY_CODE_LIMIT.toLocaleString("en-IN")} orders or fewer and try again.`);
  if (expectedCount !== undefined && rows.length !== expectedCount) refuse(409, "The eligible order count changed. Refresh the list and review it again.");
  if (!rows.length) refuse(404, "No eligible delivery codes match these filters.");
  return revealOnly ? rows : labelRows(rows);
}

export async function deliveryCodeOptions({ type, q = "", selected = "" }, warehouseId) {
  if (!["agent", "store"].includes(type) || [q, selected].some(value => typeof value !== "string" || value.length > 100)) refuse(400, "Invalid delivery-code filter");
  const agent = type === "agent", id = agent ? "$agentId" : "$consumerId";
  const regex = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const base = [{ $match: { ...warehouseFilter(warehouseId), ...eligibleStatus } }, ...codeStore(false), sort,
    { $group: { _id: id, label: { $first: warehouseId ? "$deliveryAddress.storeName" : { $ifNull: ["$codeStore.storeName", "$deliveryAddress.storeName"] } } } }];
  if (agent) base.push({ $lookup: { from: Agent.collection.name, localField: "_id", foreignField: "agentId", as: "agents", pipeline: [{ $project: { name: 1 } }] } },
    { $set: { label: { $first: "$agents.name" } } });
  const [options] = await Order.aggregate([...base,
    { $facet: { matches: [{ $match: { _id: { $type: "string", $ne: "" }, $or: [{ _id: regex }, { label: regex }] } }, { $sort: { label: 1, _id: 1 } }, { $limit: 30 }],
      selected: [{ $match: { _id: selected } }, { $limit: 1 }] } }]).allowDiskUse(true);
  const rows = [...options.selected.filter(() => selected && !options.matches.some(match => match._id === selected)), ...options.matches];
  return { success: true, options: rows.map(row => ({ value: row._id, label: row.label && row.label !== row._id ? `${row.label} · ${row._id}` : row._id })) };
}

export function refuse(status, message) {
  throw Object.assign(new Error(message), { status });
}

export async function auditDeliveryCodeAccess(user, action, details, consumerIds = []) {
  const requestId = randomUUID();
  await AdminAudit.create({
    requestId, requestHash: createHash("sha256").update(requestId).digest("hex"), action,
    actor: { id: String(user.employeeId || user.id || "ADMIN"), role: user.role, name: user.name || "" },
    outcome: "COMPLETED", consumerIds, details,
  });
}
