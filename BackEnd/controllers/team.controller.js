import crypto from "node:crypto";
import mongoose from "mongoose";
import Agent from "../models/Agent.js";
import Employee from "../models/Employee.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import Product from "../models/Product.js";
import Target from "../models/Target.js";
import TeamRate from "../models/TeamRate.js";
import Warehouse from "../models/Warehouse.js";
import Order from "../models/Order.js";
import { actorOf, refuse, runAdminOperation } from "../services/adminManagement.service.js";
import { guardTeam, partnerWorkScope } from "../services/teamScope.service.js";
import { listWorkspaceOrders } from "../services/orderWorkspace.service.js";
import { leaderboardRange, rankLeaderboard } from "../services/leaderboard.service.js";
import { TIER_FIELDS } from "../utils/pricing.js";
import { TARGET_TYPES, windowEnd } from "../utils/targets.js";
import { warehouseHandler } from "./warehouse.controller.js";
import { notifyAgentRates } from "../services/rateNotification.service.js";

export const listTeams = warehouseHandler(async ({ user }) => {
  const admin = user.role === "ADMIN";
  const warehouses = await Warehouse.find({ teamLeader: admin ? { $exists: true } : user.id })
    .select("warehouseId name status teamLeader teamCashVerification revision").sort("name").lean();
  const employees = admin ? await Employee.find({ status: "ACTIVE" }).select("name employeeId").sort("name").lean() : undefined;
  return { success: true, admin, warehouses, employees };
});

export const saveTeam = warehouseHandler(req => {
  const { name, leaderId, verifyCash, expectedRevision = 0, requestId } = req.body || {};
  const existingId = req.warehouseScope?.warehouseId;
  if (typeof name !== "string" || !name.trim() || name.trim().length > 120 ||
    typeof leaderId !== "string" || !mongoose.isValidObjectId(leaderId) || typeof verifyCash !== "boolean" ||
    !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) refuse("Enter a valid team name and active employee.");
  const patch = { name: name.trim(), teamLeader: leaderId, teamCashVerification: verifyCash };
  return runAdminOperation({ requestId, input: { existingId, expectedRevision, patch }, action: "SAVE_TEAM", actor: actorOf(req.user),
    work: async session => {
      if (!await Employee.exists({ _id: leaderId, status: "ACTIVE" }).session(session)) refuse("Choose an active employee.", 409);
      if (await Warehouse.exists({ teamLeader: leaderId, warehouseId: { $ne: existingId ?? "" } }).session(session)) refuse("This employee already leads another team.", 409);
      if (!existingId) {
        const warehouseId = "TM-" + crypto.randomBytes(8).toString("hex").toUpperCase();
        await Warehouse.create([{ ...patch, warehouseId }], { session });
        return { result: { success: true, warehouseId }, details: { warehouseId, after: patch } };
      }
      const before = await Warehouse.findOneAndUpdate({ warehouseId: existingId, revision: expectedRevision },
        { $set: patch, $inc: { revision: 1 } }, { session, returnDocument: "before" }).lean();
      if (!before) refuse("The team changed. Refresh before saving.", 409);
      return { result: { success: true, warehouseId: existingId }, details: { warehouseId: existingId, before, after: patch } };
    } });
});

const workspace = async warehouseId => Agent.find({ warehouseId, status: "APPROVED" }).select("agentId name").sort("name").lean();
export const teamDeliveryPartners = warehouseHandler(async ({ warehouseScope: { warehouseId } }) => ({
  success: true, partners: await DeliveryPartner.find({ warehouseId, status: "ACTIVE" }).select("name").sort("name").lean(),
}));

export const teamOrderHistory = warehouseHandler(async ({ warehouseScope: { warehouseId }, query }) => {
  const [agents, partners] = await Promise.all([
    Agent.distinct("agentId", { warehouseId }), DeliveryPartner.distinct("_id", { warehouseId }),
  ]);
  return listWorkspaceOrders(query, { warehouseId, historyScope: {
    $and: [partnerWorkScope(warehouseId), { warehouseId: { $ne: warehouseId } }],
    $or: [{ agentId: { $in: agents } }, { "delivery.partnerId": { $in: partners } }],
  } });
});

export const teamLeaderboard = warehouseHandler(async ({ warehouseScope: { warehouseId }, query }) => {
  const { start, end } = leaderboardRange(query.from, query.to);
  const period = { $gte: start, $lt: end };
  const [agents, partners] = await Promise.all([
    Agent.find({ warehouseId, status: "APPROVED", accessStatus: { $in: [null, "ACTIVE"] } }).select("agentId name").lean(),
    DeliveryPartner.find({ warehouseId, status: "ACTIVE" }).select("name").lean(),
  ]);
  const [agentResults, partnerResults] = await Promise.all([
    Order.aggregate([
      { $match: { warehouseId, agentId: { $in: agents.map(agent => agent.agentId) }, createdAt: period, status: { $ne: "CANCELLED" } } },
      { $group: { _id: "$agentId", sales: { $sum: "$totalAmount" }, orders: { $sum: 1 } } },
    ]),
    Order.aggregate([
      { $match: { warehouseId, status: "DELIVERED", "delivery.deliveredAt": period, "delivery.partnerId": { $in: partners.map(partner => partner._id) } } },
      { $group: { _id: "$delivery.partnerId", delivered: { $sum: 1 } } },
    ]),
  ]);
  const sales = new Map(agentResults.map(row => [row._id, row]));
  const deliveries = new Map(partnerResults.map(row => [String(row._id), row.delivered]));
  const agentRows = rankLeaderboard(agents.map(agent => ({
    agentId: agent.agentId, name: agent.name, sales: sales.get(agent.agentId)?.sales ?? 0, orders: sales.get(agent.agentId)?.orders ?? 0,
  })), "SALES", agents.length);
  const deliveryRows = partners.map(partner => ({ id: String(partner._id), name: partner.name, delivered: deliveries.get(String(partner._id)) ?? 0 }))
    .sort((a, b) => b.delivered - a.delivered || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  let previous = null, rank = 0;
  return { success: true, agents: agentRows, partners: deliveryRows.map((partner, index) => {
    if (previous !== partner.delivered) rank = index + 1;
    previous = partner.delivered;
    return { ...partner, rank };
  }) };
});
const tiers = Object.values(TIER_FIELDS);

export const listTeamRates = warehouseHandler(async ({ warehouseScope: { warehouseId }, query }) => {
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const expression = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const filter = { status: "ACTIVE", ...(search && { $or: [{ name: expression }, { sku: expression }] }) };
  const page = Number(query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) refuse("Choose a valid page.");
  const [agents, products, total] = await Promise.all([workspace(warehouseId),
    Product.find(filter).select("name sku packSize uom packetsPerChain pricingUnit blockedStoreTypes").sort({ name: 1, _id: 1 }).skip((page - 1) * 25).limit(25).lean(),
    Product.countDocuments(filter)]);
  const rates = await TeamRate.find({ warehouseId, product: { $in: products.map(row => row._id) }, agentId: { $in: ["", ...agents.map(agent => agent.agentId)] } }).lean();
  return { success: true, agents, products, rates, page, total };
});

export const saveTeamRate = warehouseHandler(req => {
  const { warehouseId } = req.warehouseScope;
  const { productId } = req.params;
  const { agentId = "", prices, requestId } = req.body || {};
  if (!mongoose.isValidObjectId(productId) || typeof agentId !== "string" || !prices || typeof prices !== "object" ||
    Array.isArray(prices) || Object.entries(prices).some(([key, value]) =>
      !tiers.includes(key) || typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 10000000 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.000001)) refuse("Enter valid channel rates with up to two decimal places.");
  const filter = { warehouseId, agentId, product: productId };
  return runAdminOperation({ requestId, input: { filter, prices }, action: "SAVE_TEAM_RATE", actor: actorOf(req.user), work: async session => {
    await guardTeam(warehouseId, req.user, session);
    if (agentId && !await Agent.exists({ warehouseId, agentId, status: "APPROVED" }).session(session)) refuse("Agent not found in this team.", 404);
    const product = await Product.findOneAndUpdate({ _id: productId, status: "ACTIVE" },
      { $inc: { warehouseStockActivityVersion: 1 } }, { session, timestamps: false }).select("blockedStoreTypes").lean();
    if (!product) refuse("Product not found.", 404);
    if ((product.blockedStoreTypes || []).some(type => Object.hasOwn(prices, TIER_FIELDS[type]))) refuse("Admin has blocked a selected channel for this product.");
    const before = await TeamRate.findOne(filter).session(session).lean();
    if (tiers.every(key => before?.prices?.[key] === prices[key])) return { result: { success: true }, details: { ...filter, unchanged: true } };
    if (Object.keys(prices).length) await TeamRate.updateOne(filter, { $set: { prices } }, { upsert: true, session });
    else await TeamRate.deleteOne(filter, { session });
    await notifyAgentRates("Your catalogue rates changed. Open the Agent App to review them.", session, agentId, warehouseId);
    return { result: { success: true }, details: { ...filter, before: before?.prices, after: prices } };
  } });
});

export const listTeamTargets = warehouseHandler(async ({ warehouseScope: { warehouseId } }) => ({
  success: true, agents: await workspace(warehouseId), targets: await Target.find({ teamWorkspaceId: warehouseId }).sort({ createdAt: -1 }).limit(100).lean(),
}));

export const createTeamTarget = warehouseHandler(req => {
  const { warehouseId } = req.warehouseScope;
  const { name, type, targetValue, period, agentId = "", requestId } = req.body || {};
  if (typeof name !== "string" || !name.trim() || name.trim().length > 120 || !TARGET_TYPES.includes(type) ||
    !["DAILY", "WEEKLY", "MONTHLY"].includes(period) || !Number.isSafeInteger(targetValue) || targetValue <= 0 ||
    typeof agentId !== "string") refuse("Enter a valid team target.");
  return runAdminOperation({ requestId, input: { warehouseId, name, type, targetValue, period, agentId },
    action: "CREATE_TEAM_TARGET", actor: actorOf(req.user), work: async session => {
      await guardTeam(warehouseId, req.user, session);
      const assignedAgentIds = await Agent.distinct("agentId", { warehouseId, status: "APPROVED", ...(agentId && { agentId }) }).session(session);
      if (!assignedAgentIds.length) refuse("Choose an assigned agent or add agents to the team first.");
      const startDate = new Date();
      const [target] = await Target.create([{ teamWorkspaceId: warehouseId, name: name.trim(), type,
        targetValue, period, startDate, endDate: windowEnd(startDate, period), assignedAgentIds, rewardAmount: 0 }], { session });
      return { result: { success: true, target }, details: { warehouseId, targetId: target.id, assignedAgentIds } };
    } });
});
