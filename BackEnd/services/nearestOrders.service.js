import Order from "../models/Order.js";
import Store from "../models/store.js";
import Agent from "../models/Agent.js";
import { toPoint } from "../utils/geo.js";
import { warehouseFilter } from "./warehouseAccess.service.js";
import { workspaceFilter } from "./orderWorkspace.service.js";
import { restrictTeamFilters } from "./teamScope.service.js";

const coordinate = value => typeof value === "string" && value.length <= 30 && /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim()) ? Number(value) : NaN;
const radians = value => ({ $degreesToRadians: value });
const halfDifference = (value, origin) => ({ $divide: [{ $subtract: [value, origin] }, 2] });
const sineSquared = angle => ({ $pow: [{ $sin: radians(angle) }, 2] });
const validAxis = (value, limit) => [{ $isNumber: value }, { $gte: [value, -limit] }, { $lte: [value, limit] }];

function distanceExpression(reference) {
  const lat = "$point.latitude", lng = "$point.longitude";
  const haversine = { $add: [sineSquared(halfDifference(lat, reference.latitude)), { $multiply: [
    { $cos: radians(lat) }, { $cos: radians(reference.latitude) }, sineSquared(halfDifference(lng, reference.longitude)),
  ] }] };
  return { $cond: [{ $and: [...validAxis(lat, 90), ...validAxis(lng, 180), { $or: [{ $ne: [lat, 0] }, { $ne: [lng, 0] }] }] },
    { $multiply: [12742, { $asin: { $sqrt: { $max: [0, { $min: [1, haversine] }] } } }] }, null] };
}

export async function nearestOrderStores(query, scope) {
  const warehouseId = scope?.warehouseId ?? null;
  const reference = toPoint(scope ? scope.warehouse.location : { latitude: coordinate(query.latitude), longitude: coordinate(query.longitude) });
  if (!reference) throw Object.assign(new Error(scope ? "This warehouse needs valid saved GPS coordinates to sort by distance." : "Enter a valid reference latitude and longitude."), { status: 400 });
  const { filter, statusMatch, page, pageSize } = await workspaceFilter(query, warehouseId, restrictTeamFilters(scope));
  const matchingOrders = { ...filter, ...statusMatch };
  // Group and resolve one saved point per store before ordering and paging.
  // A transferred store can have orders in several scopes. Its live GPS only
  // belongs to the scope of the Agent who currently manages it.
  const [result] = await Order.aggregate([
    { $match: matchingOrders },
    { $group: { _id: "$consumerId", orderCount: { $sum: 1 } } },
    { $lookup: { from: Store.collection.name, localField: "_id", foreignField: "consumerId", as: "store", pipeline: [
      { $project: { location: 1, storeName: 1, manager: { $cond: [{ $eq: [{ $ifNull: ["$currentAgentId", ""] }, ""] }, "$registeredBy", "$currentAgentId"] } } },
      { $lookup: { from: Agent.collection.name, localField: "manager", foreignField: "agentId", pipeline: [
        { $match: warehouseFilter(warehouseId) }, { $project: { _id: 1 } },
      ], as: "assigned" } },
      { $match: { "assigned.0": { $exists: true } } }, { $project: { location: 1, storeName: 1 } },
    ] } },
    { $set: { point: { $first: "$store.location" } } },
    { $project: { consumerId: "$_id", storeName: { $first: "$store.storeName" }, orderCount: 1, distanceKm: distanceExpression(reference) } },
    { $set: { missingGps: { $eq: ["$distanceKm", null] } } },
    { $facet: { totals: [{ $group: { _id: null, total: { $sum: 1 }, missing: { $sum: { $cond: ["$missingGps", 1, 0] } } } }],
      rows: [{ $sort: { missingGps: 1, distanceKm: 1, _id: 1 } }, { $skip: (page - 1) * pageSize }, { $limit: pageSize },
        { $lookup: { from: Order.collection.name, localField: "_id", foreignField: "consumerId", as: "orders", pipeline: [
          { $match: matchingOrders }, { $sort: { createdAt: -1, _id: -1 } }, { $limit: 12 },
          { $project: { _id: 0, orderId: 1, status: 1, createdAt: 1, "deliveryAddress.storeName": 1 } },
        ] } },
        { $set: { storeName: { $ifNull: ["$storeName", { $first: "$orders.deliveryAddress.storeName" }, "$_id"] } } },
        { $unset: "orders.deliveryAddress" }] } },
  ]).allowDiskUse(true);
  const { total = 0, missing = 0 } = result.totals[0] || {};
  return { success: true, stores: result.rows, total, missing, page, pages: Math.max(1, Math.ceil(total / pageSize)), pageSize };
}
