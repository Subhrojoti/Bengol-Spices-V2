import crypto from "node:crypto";
import DispatchMapping from "../models/DispatchMapping.js";
import mongoose from "mongoose";
import Warehouse from "../models/Warehouse.js";
import WarehouseMembership from "../models/WarehouseMembership.js";
import Agent from "../models/Agent.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import Employee from "../models/Employee.js";
import Order from "../models/Order.js";
import Return from "../models/Return.js";
import GatewayPayment from "../models/GatewayPayment.js";
import Store from "../models/store.js";
import WarehouseStock from "../models/WarehouseStock.js";
import { actorOf, refuse, runAdminOperation } from "../services/adminManagement.service.js";
import { warehouseFilter, warehouseIdPattern, warehousePermissionKeys } from "../services/warehouseAccess.service.js";
import { agentMaySignIn } from "../utils/agentAccess.js";
import { assignmentFilter } from "../services/storeAccess.service.js";
import { readStoreDirectory } from "../services/storeDirectory.service.js";
import { getSalesOverview } from "../services/dashboardSales.service.js";
import { dashboardActivityRange, getDashboardActivity } from "../services/dashboardActivity.service.js";
import { guardTeam, isTeam, restrictTeamFilters, teamAgentRoster, validateTeamAgentFilters } from "../services/teamScope.service.js";
import { teamAgentId, teamDateWindow } from "../services/teamFilters.service.js";

export const warehouseHandler = action => async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  try { res.json(await action(req)); }
  catch (error) {
    if (!error.status) console.error("WAREHOUSE ERROR:", error.message);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Could not complete the warehouse operation. Try again." });
  }
};

const text = (value, label, max) => {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) refuse(`Enter a valid ${label}.`);
  return value.trim();
};
const number = (value, min, max, label) => {
  if (!Number.isFinite(value) || value < min || value > max) refuse(`Enter a valid ${label}.`);
  return value;
};
const revision = value => {
  if (!Number.isSafeInteger(value) || value < 0) refuse("Refresh the warehouse information before saving.");
  return value;
};
const details = input => {
  const address = input?.address, location = input?.location, contact = input?.contact;
  if (!/^\d{6}$/.test(address?.pincode) || typeof address.pincode !== "string") refuse("Enter a six-digit pincode.");
  if (typeof contact?.phone !== "string" || !/^\+?[0-9 -]{7,20}$/.test(contact.phone) || contact.phone.replace(/\D/g, "").length < 7) refuse("Enter a valid contact phone.");
  if (typeof contact.email !== "string" || contact.email.length > 254 || (contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email))) refuse("Enter a valid contact email or leave it blank.");
  if (!["ACTIVE", "INACTIVE"].includes(input.status)) refuse("Choose a warehouse status.");
  return {
    name: text(input.name, "warehouse name", 120), status: input.status,
    address: { street: text(address.street, "street address", 300), city: text(address.city, "city", 100), state: text(address.state, "state", 100), pincode: address.pincode },
    location: { latitude: number(location?.latitude, -90, 90, "latitude"), longitude: number(location?.longitude, -180, 180, "longitude") },
    contact: { name: text(contact.name, "contact name", 120), phone: contact.phone, email: contact.email },
  };
};

export const listWarehouses = warehouseHandler(async ({ user }) => {
  if (user.teamWorkspaceId) refuse("Use your team workspace.", 403);
  const admin = user.role === "ADMIN";
  const ids = admin ? null : await WarehouseMembership.distinct("warehouseId", { employee: user.id, active: true });
  return { success: true, admin, warehouses: await Warehouse.find({ teamLeader: { $exists: false }, ...(ids && { warehouseId: { $in: ids } }) })
    .select("warehouseId name status address revision createdAt").sort({ name: 1, warehouseId: 1 }).lean() };
});

export const getWarehouse = warehouseHandler(req => ({ success: true, ...req.warehouseScope,
  permissionKeys: req.warehouseScope.admin ? warehousePermissionKeys : undefined }));

export const createWarehouse = warehouseHandler(req => {
  const input = details(req.body?.warehouse);
  return runAdminOperation({ requestId: req.body.requestId, input, action: "CREATE_WAREHOUSE", actor: actorOf(req.user), work: async session => {
    const warehouseId = `WH-${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
    const [warehouse] = await Warehouse.create([{ ...input, warehouseId }], { session });
    return { result: { success: true, warehouse: warehouse.toObject() }, details: { warehouseId, after: input } };
  } });
});

export const updateWarehouse = warehouseHandler(req => {
  const { warehouseId } = req.warehouseScope;
  const expectedRevision = revision(req.body?.expectedRevision);
  const patch = details(req.body?.warehouse);
  return runAdminOperation({ requestId: req.body.requestId, input: { warehouseId, expectedRevision, patch }, action: "UPDATE_WAREHOUSE", actor: actorOf(req.user), work: async session => {
    const before = await Warehouse.findOne({ warehouseId, revision: expectedRevision }).session(session).lean();
    if (!before) refuse("Warehouse details changed. Refresh before saving.", 409);
    const warehouse = await Warehouse.findOneAndUpdate({ warehouseId, revision: expectedRevision }, { $set: patch, $inc: { revision: 1 } }, { new: true, session }).lean();
    return { result: { success: true, warehouse }, details: { warehouseId, before, after: patch } };
  } });
});

const people = { AGENT: { model: Agent, filter: { status: "APPROVED", accessStatus: { $in: [null, "ACTIVE"] } }, code: "agentId" },
  DELIVERY_PARTNER: { model: DeliveryPartner, filter: { status: "ACTIVE" } }, EMPLOYEE: { model: Employee, filter: { status: "ACTIVE" }, code: "employeeId" } };
const personView = (row, code) => ({ id: String(row._id), name: row.name, code: row[code],
  warehouseId: row.warehouseId ?? null, revision: row.warehouseRevision || 0 });

export const warehouseStaff = warehouseHandler(async req => {
  const { warehouseId } = req.warehouseScope;
  const view = String(req.query.view || "assigned");
  if (!["assigned", "eligible"].includes(view) || !Object.hasOwn(people, req.query.role)) refuse("Choose a staff type and list.");
  const { model, filter, code } = people[req.query.role];
  if (req.warehouseScope.team && model === Employee) refuse("Set the Team Leader in team settings.");
  const page = Number(req.query.page || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) refuse("Choose a valid page.");
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 80) : "";
  const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const query = { ...(view === "eligible" ? filter : {}), ...(search ? { $or: [{ name: pattern }, ...(code ? [{ [code]: pattern }] : [])] } : {}) };
  const memberships = model === Employee ? await WarehouseMembership.find({ warehouseId, ...(view === "assigned" && { active: true }) }).lean() : [];
  const grants = new Map(memberships.map(grant => [String(grant.employee), grant]));
  if (view === "assigned") Object.assign(query, model === Employee ? { _id: { $in: memberships.map(grant => grant.employee) } } : { warehouseId });
  const [rows, total] = await Promise.all([model.find(query).select(`name status ${code || ""} +warehouseId +warehouseRevision`)
    .sort({ name: 1, _id: 1 }).skip((page - 1) * 25).limit(25).lean(), model.countDocuments(query)]);
  return { success: true, page, total, staff: rows.map(row => {
    const result = personView(row, code), grant = grants.get(result.id);
    return model !== Employee ? result : { ...result, assigned: grant?.active === true, revision: grant?.revision ?? 0, permissions: grant?.permissions || {} };
  }) };
});

const activeReturns = ["PICKUP_ASSIGNED", "PICKED_UP", "RECEIVED_AT_WAREHOUSE"];
const unsettledGateway = ["QR_OPEN", "PROCESSING", "FAILED", "REFUND_FAILED"];
export const updateWarehouseStaff = warehouseHandler(req => {
  const { warehouseId } = req.warehouseScope;
  const { role, staffId } = req.params;
  const input = req.body || {};
  if (!Object.hasOwn(people, role) || !mongoose.isValidObjectId(staffId) || typeof input.assigned !== "boolean") refuse("Choose a valid staff member and assignment action.");
  const currentRevision = revision(input.expectedRevision);
  const permissions = input.permissions ?? {};
  if (!permissions || typeof permissions !== "object" || Array.isArray(permissions) || Object.entries(permissions).some(([key, value]) => !warehousePermissionKeys.includes(key) || typeof value !== "boolean")) refuse("Choose supported warehouse permissions.");
  const { model } = people[role];
  return runAdminOperation({ requestId: input.requestId, input: { warehouseId, role, staffId, currentRevision, assigned: input.assigned, permissions }, action: "CHANGE_WAREHOUSE_STAFF", actor: actorOf(req.user), work: async session => {
    const warehouse = await Warehouse.findOne({ warehouseId }).session(session).lean();
    if (input.assigned && warehouse?.status !== "ACTIVE") refuse("Activate the warehouse before assigning staff.", 409);
    const staff = await model.findById(staffId).select("name status accessStatus agentId +warehouseId +warehouseRevision").session(session).lean();
    if (!staff || (input.assigned && !(role === "AGENT" ? agentMaySignIn(staff) : staff.status === "ACTIVE"))) refuse("This staff member is no longer eligible.", 409);
    let before, after;
    if (role === "EMPLOYEE") {
      if (req.warehouseScope.team) refuse("Set the Team Leader in team settings.");
      const key = { warehouseId, employee: staff._id };
      const grant = await WarehouseMembership.findOne(key).session(session).lean();
      if ((grant?.revision || 0) !== currentRevision || (!input.assigned && !grant?.active)) refuse("Membership changed. Refresh and review again.", 409);
      before = grant?.active ? grant.permissions : null;
      after = input.assigned ? permissions : null;
      await WarehouseMembership.updateOne(key, { $set: { active: input.assigned, permissions: after || {} }, $inc: { revision: 1 } }, { upsert: true, session });
    } else {
      before = staff.warehouseId ?? null;
      after = input.assigned ? warehouseId : null;
      if (before && after && isTeam(before) !== isTeam(after)) refuse("Remove the current team or warehouse assignment first.", 409);
      const teamMove = isTeam(before) || isTeam(after);
      if (teamMove) {
        await guardTeam(warehouseId, req.user, session);
        if (before !== warehouseId) await guardTeam(before, req.user, session);
      }
      if (currentRevision !== (staff.warehouseRevision || 0) || (!input.assigned && before !== warehouseId) || before === after) refuse("Assignment changed or is already set. Refresh and review again.", 409);
      if (!teamMove && role === "DELIVERY_PARTNER") {
        if (await Order.exists({ "delivery.partnerId": staff._id, status: { $nin: ["DELIVERED", "CANCELLED"] } }).session(session)
          || await Return.exists({ "pickup.partnerId": staff._id, status: { $in: activeReturns } }).session(session)) refuse("Resolve the partner’s active deliveries or return pickups first.", 409);
      }
      const collector = role === "AGENT" ? { agentId: staff.agentId, purpose: "ORDER_INITIAL" } : { "collectedBy.id": staffId, "collectedBy.role": role };
      if (!teamMove && await GatewayPayment.exists({ ...collector, status: { $in: unsettledGateway } }).session(session)) refuse("Resolve the pending online payment or QR first.", 409);
      // A roster move ends the old team's rule, never an existing assignment.
      if ((role === "AGENT" && staff.agentId) || (role === "DELIVERY_PARTNER" && isTeam(before))) {
        const match = role === "AGENT" ? { agentId: staff.agentId } : { partnerId: staff._id };
        await DispatchMapping.updateMany({ ...match, warehouseId: before, enabled: { $ne: false } }, { $set: { enabled: false } }, { session });
      }
      await model.updateOne({ _id: staff._id }, { $set: { warehouseId: after }, $inc: { warehouseRevision: 1 } }, { session });
    }
    if (input.assigned) {
      // Serialize against warehouse closure without changing its details revision.
      const updated = await Warehouse.updateOne({ warehouseId, status: "ACTIVE" }, { $currentDate: { updatedAt: true } }, { session, timestamps: false });
      if (!updated.matchedCount) refuse("The warehouse is no longer active.", 409);
    }
    return { result: { success: true }, details: { warehouseId, role, staffId, before, after } };
  } });
});

export const warehouseDashboard = warehouseHandler(async ({ query, warehouseScope: { warehouseId, team } }) => {
  const now = new Date();
  const agentId = team ? await teamAgentId(warehouseId, query.agentId) : null;
  if (query.chartRange !== undefined) {
    return { success: true, activity: await getDashboardActivity(query, warehouseId, now, agentId) };
  }
  const chartQuery = team && (query.from !== undefined || query.to !== undefined)
    ? { chartRange: "custom", from: query.from, to: query.to } : undefined;
  const range = chartQuery ? dashboardActivityRange(chartQuery, now) : null;
  const date = range ? { $gte: range.start, $lt: range.end } : null;
  const orderScope = { ...warehouseFilter(warehouseId), ...(agentId && { agentId }), ...(date && { createdAt: date }) };
  const [agents, deliveryPartners, employees, orders, sales, returns, lowStock, activity] = await Promise.all([
    Agent.find({ warehouseId, ...(agentId && { agentId }) }).select("agentId").lean(), DeliveryPartner.countDocuments({ warehouseId }),
    WarehouseMembership.countDocuments({ warehouseId, active: true }),
    Order.aggregate([{ $match: orderScope }, { $group: { _id: "$status", count: { $sum: 1 }, value: { $sum: "$totalAmount" }, due: { $sum: "$dueAmount" } } }]),
    getSalesOverview(now, warehouseId, { agentId, range }),
    Order.aggregate([{ $match: orderScope }, { $lookup: { from: "returns", localField: "orderId", foreignField: "orderId", pipeline: [{ $match: { status: { $ne: "CANCELLED" } } }], as: "returns" } },
      { $group: { _id: null, total: { $sum: { $size: "$returns" } } } }]),
    WarehouseStock.countDocuments({ warehouseId, available: { $lt: 10 } }),
    getDashboardActivity(chartQuery, warehouseId, now, agentId),
  ]);
  const stores = agents.length ? await Store.countDocuments({ status: "ACTIVE", ...(date && { createdAt: date }),
    ...assignmentFilter({ $in: agents.map(agent => agent.agentId) }) }) : 0;
  return { success: true, staff: { agents: agents.length, deliveryPartners, employees }, stores, orders, sales: sales.allTime, returns: returns[0]?.total || 0, lowStock, activity };
});

export const warehouseStores = warehouseHandler(async ({ query, warehouseScope }) => {
  const { warehouseId } = warehouseScope;
  const roster = restrictTeamFilters(warehouseScope) ? await teamAgentRoster(warehouseId) : null;
  validateTeamAgentFilters(roster, query.creator, query.manager ?? query.agentId);
  const agents = roster ? roster.map(agent => agent.agentId) : await Agent.distinct("agentId", { warehouseId });
  const dates = warehouseScope.team ? teamDateWindow(query) : null;
  if (warehouseScope.team && query.storeView === "REGISTERED") {
    const creator = await teamAgentId(warehouseId, query.agentId);
    // An originating agent may no longer manage a store. Never disclose its new manager or contact details outside the team.
    const directory = await readStoreDirectory({ search: query.search, page: query.page, creator }, true,
      { registeredBy: { $in: agents }, ...(dates && { createdAt: dates }) }, true);
    const members = new Set(agents);
    directory.stores = directory.stores.map(store => members.has(store.currentAgentId) ? store : {
      consumerId: store.consumerId, storeName: store.storeName, registeredBy: store.registeredBy,
      creatorName: store.creatorName, createdAt: store.createdAt, transferred: true,
    });
    return directory;
  }
  return readStoreDirectory(query, true, { ...assignmentFilter({ $in: agents }), ...(dates && { createdAt: dates }) });
});
