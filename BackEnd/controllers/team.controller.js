import { canBrowseTeams } from "../services/warehouseAccess.service.js";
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
import { actorOf, hash, refuse, runAdminOperation } from "../services/adminManagement.service.js";
import { teamIdPattern, defaultTeamGrants, guardTeam, partnerWorkScope, restrictTeamFilters, teamAgentRoster } from "../services/teamScope.service.js";
import { listWorkspaceOrders } from "../services/orderWorkspace.service.js";
import { agentChoice } from "../services/agentSelection.service.js";
import { leaderboardRange, rankLeaderboard } from "../services/leaderboard.service.js";
import { effectivePrice, TIER_FIELDS } from "../utils/pricing.js";
import { PERIODS, TEAM_TARGET_TYPES, windowEnd } from "../utils/targets.js";
import { settleTarget } from "../services/target.service.js";
import { assignedTargetAgents, summarizeTeamTarget, targetAchievement, teamSalesProgress } from "../services/teamTargets.service.js";
import { warehouseHandler } from "./warehouse.controller.js";
import { notifyAgentRates } from "../services/rateNotification.service.js";
import { teamAgentId, teamDateWindow, teamPartnerRoster } from "../services/teamFilters.service.js";
import AgentTargetProgress from "../models/AgentTargetProgress.js";
import { readTeamCatalogue } from "../services/teamCatalogue.service.js";

export const listTeamCatalogue = warehouseHandler(({ warehouseScope, query }) => readTeamCatalogue(warehouseScope.warehouseId, query));

export const listTeams = warehouseHandler(async ({ user, query }) => {
  const admin = user.role === "ADMIN";
  const viewer = await canBrowseTeams(user);
  if (!admin && !viewer && !user.teamWorkspaceId) refuse("You do not have access to team details.", 403);
  const criteria = admin || viewer ? { teamLeader: { $exists: true } } : { teamLeader: user.id, status: "ACTIVE" };
  const warehouses = await Warehouse.find({ warehouseId: teamIdPattern, ...criteria })
    .select(viewer ? "warehouseId name status revision -_id" : "warehouseId name status teamLeader teamCashVerification revision")
    .sort("name").lean();
  const employees = admin ? await Employee.find({ status: "ACTIVE" }).select("name employeeId").sort("name").lean() : undefined;
  if ((admin || viewer) && query.summary === "1") {
    const ids = warehouses.map(item => item.warehouseId);
    const counts = await Order.aggregate([
      { $match: { warehouseId: { $in: ids }, status: { $ne: "CANCELLED" } } },
      { $group: { _id: "$warehouseId", orders: { $sum: 1 }, value: { $sum: "$totalAmount" },
        due: { $sum: "$dueAmount" }, delivered: { $sum: { $cond: [{ $eq: ["$status", "DELIVERED"] }, 1, 0] } } } },
    ]);
    const byTeam = new Map(counts.map(row => [row._id, row]));
    for (const team of warehouses) team.summary = byTeam.get(team.warehouseId) || { orders: 0, value: 0, due: 0, delivered: 0 };
  }
  return { success: true, admin, viewer, warehouses, employees };
});

export const saveTeam = warehouseHandler(req => {
  const { name, leaderId, verifyCash, teamGrants, expectedRevision = 0, requestId } = req.body || {};
  const existingId = req.warehouseScope?.warehouseId;
  if (typeof name !== "string" || !name.trim() || name.trim().length > 120 ||
    typeof leaderId !== "string" || !mongoose.isValidObjectId(leaderId) || typeof verifyCash !== "boolean" ||
    !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) refuse("Enter a valid team name and active employee.");
  const patch = { name: name.trim(), teamLeader: leaderId, teamCashVerification: verifyCash };
  if (teamGrants !== undefined) {
    if (!teamGrants || typeof teamGrants !== "object" || Array.isArray(teamGrants) ||
      Object.entries(teamGrants).some(([key, value]) => !Object.hasOwn(defaultTeamGrants, key) || typeof value !== "boolean")) {
      refuse("Choose supported Team Leader permissions.");
    }
    patch.teamGrants = Object.fromEntries(Object.keys(defaultTeamGrants).map(key => [key, teamGrants[key] === true]));
  }
  return runAdminOperation({ requestId, input: { existingId, expectedRevision, patch }, action: "SAVE_TEAM", actor: actorOf(req.user),
    work: async session => {
      const leader = await Employee.updateOne({ _id: leaderId, status: "ACTIVE", role: "EMPLOYEE" }, { $currentDate: { updatedAt: true } }, { session, timestamps: false });
      if (!leader.matchedCount) refuse("Choose an active employee.", 409);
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

export const teamFilterOptions = warehouseHandler(async ({ warehouseScope: { warehouseId } }) => {
  const [agents, partners] = await Promise.all([teamAgentRoster(warehouseId, true), teamPartnerRoster(warehouseId)]);
  return { success: true, agents: agents.map(agentChoice), partners: partners.map(({ _id, name }) => ({ id: String(_id), name })) };
});

export const teamOrderHistory = warehouseHandler(async ({ warehouseScope, query }) => {
  const { warehouseId } = warehouseScope;
  const agents = (await teamAgentRoster(warehouseId)).map(agent => agent.agentId);
  return listWorkspaceOrders(query, { warehouseId, rosterOnly: restrictTeamFilters(warehouseScope), historyScope: {
    agentId: { $in: agents },
    $and: [partnerWorkScope(warehouseId), { warehouseId: { $ne: warehouseId } }],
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
const rateFields = "name sku category packSize uom packetsPerChain pricingUnit blockedStoreTypes variantBlocked price discountPrice " + tiers.join(" ");
const activeRateAgent = { status: "APPROVED", accessStatus: { $in: [null, "ACTIVE"] } };
const defaultsFor = item => Object.fromEntries(Object.entries(TIER_FIELDS).map(([type, key]) => [key, effectivePrice(item, type).price]));
// Only pricing inputs affect the editor. A stock reservation should not invalidate an open form.
const rateVersion = (product, agentId, team, individual) => hash([
  product._id, agentId, product.uom, product.packSize, product.packetsPerChain, product.pricingUnit,
  product.blockedStoreTypes, defaultsFor(product), tiers.map(key => [team?.[key], individual?.[key]]),
]);

export const listTeamRates = warehouseHandler(async ({ warehouseScope: { warehouseId }, query }) => {
  const { agentId } = query;
  if (agentId !== undefined && (typeof agentId !== "string" || agentId.length > 80)) refuse("Choose a team agent.");
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const expression = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const filter = { status: "ACTIVE", ...(search && { $or: [{ name: expression }, { sku: expression }, { packSize: expression }] }) };
  if (query.category !== undefined) {
    if (typeof query.category !== "string" || query.category.length > 120) refuse("Choose a valid category.");
    if (query.category) filter.category = query.category;
  }
  const page = Number(query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) refuse("Choose a valid page.");
  const [agents, items, total, categories] = await Promise.all([
    Agent.find({ warehouseId, ...activeRateAgent }).select("agentId name").sort("name").lean(),
    Product.find(filter).select(rateFields).sort({ name: 1, _id: 1 }).skip((page - 1) * 25).limit(25).lean(),
    Product.countDocuments(filter), Product.distinct("category", { status: "ACTIVE" })]);
  if (agentId && !agents.some(agent => agent.agentId === agentId)) refuse("Choose an active agent in this team.");
  // Older clients switch agents locally and omit agentId. New clients request just the layers on screen.
  const owners = agentId === undefined ? ["", ...agents.map(agent => agent.agentId)] : agentId ? ["", agentId] : [""];
  const rates = await TeamRate.find({ warehouseId, product: { $in: items.map(row => row._id) }, agentId: { $in: owners } }).lean();
  const prices = new Map(rates.map(row => [row.product + ":" + row.agentId, row.prices]));
  const products = items.map(item => ({
    ...item, defaultRates: defaultsFor(item),
    ...(agentId !== undefined && { rateVersion: rateVersion(item, agentId, prices.get(item._id + ":"),
      agentId ? prices.get(item._id + ":" + agentId) : undefined) }),
  }));
  return { success: true, agents, products, rates, categories: categories.filter(Boolean).sort(), page, total };
});

export const saveTeamRate = warehouseHandler(req => {
  const { warehouseId } = req.warehouseScope;
  const { productId } = req.params;
  const { agentId = "", prices, requestId, expectedVersion } = req.body || {};
  if (!mongoose.isValidObjectId(productId) || typeof agentId !== "string" || !prices || typeof prices !== "object" ||
    Array.isArray(prices) || Object.entries(prices).some(([key, value]) =>
      !tiers.includes(key) || typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 10000000 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.000001)) refuse("Enter valid channel rates with up to two decimal places.");
  const filter = { warehouseId, agentId, product: productId };
  return runAdminOperation({ requestId, input: { filter, prices, expectedVersion }, action: "SAVE_TEAM_RATE", actor: actorOf(req.user), work: async session => {
    await guardTeam(warehouseId, req.user, session, ["canManageTeamRates"]);
    if (agentId && !await Agent.exists({ warehouseId, agentId, ...activeRateAgent }).session(session)) refuse("Agent not found or inactive in this team.", 404);
    const product = await Product.findOneAndUpdate({ _id: productId, status: "ACTIVE", variantBlocked: { $ne: true } },
      { $inc: { warehouseStockActivityVersion: 1 } }, { session, timestamps: false }).select(rateFields).lean();
    if (!product) refuse("This product is blocked or no longer available.", 404);
    const before = await TeamRate.findOne(filter).session(session).lean();
    if (expectedVersion !== undefined) {
      const team = agentId ? await TeamRate.findOne({ ...filter, agentId: "" }).session(session).lean() : before;
      if (expectedVersion !== rateVersion(product, agentId, team?.prices, agentId ? before?.prices : undefined)) {
        refuse("Rates or product details changed. Reload rates and review the latest values before saving.", 409);
      }
    }
    const next = { ...prices };
    for (const type of product.blockedStoreTypes || []) {
      const key = TIER_FIELDS[type];
      if (Object.hasOwn(prices, key)) refuse("Admin has blocked a selected channel for this product.");
      if (before?.prices?.[key] != null) next[key] = before.prices[key];
    }
    if (tiers.every(key => before?.prices?.[key] === next[key])) return { result: { success: true }, details: { ...filter, unchanged: true } };
    if (Object.keys(next).length) await TeamRate.updateOne(filter, { $set: { prices: next } }, { upsert: true, session });
    else await TeamRate.deleteOne(filter, { session });
    await notifyAgentRates("Your catalogue rates changed. Open the Agent App to review them.", session, agentId, warehouseId);
    return { result: { success: true }, details: { ...filter, before: before?.prices, after: next } };
  } });
});

export const listTeamTargets = warehouseHandler(async ({ warehouseScope: { warehouseId }, query }) => {
  const now = new Date();
  const agentId = await teamAgentId(warehouseId, query.agentId);
  const range = teamDateWindow(query);
  const filter = { teamWorkspaceId: warehouseId, teamDeletedAt: null, ...(agentId && { assignedAgentIds: agentId }),
    ...(range?.$gte && { endDate: { $gt: range.$gte } }), ...(range?.$lt && { startDate: { $lt: range.$lt } }) };
  const requested = query.page === undefined ? 1 : Number(query.page);
  if (query.page !== undefined && (typeof query.page !== "string" || !/^\d+$/.test(query.page) ||
    !Number.isSafeInteger(requested) || requested < 1 || requested > 10_000)) refuse("Choose a valid target page.");
  const pageSize = query.page === undefined ? 100 : 20;
  const [agents, total] = await Promise.all([workspace(warehouseId), Target.countDocuments(filter)]);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requested, pages);
  const targets = await Target.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean();
  const [sales, saved] = await Promise.all([
    teamSalesProgress(targets, { warehouseId, now, agentId, includeEnded: true }),
    AgentTargetProgress.find({ targetId: { $in: targets.filter(target => target.type !== "SALES").map(target => target._id) },
      ...(agentId && { agentId }) }).select("targetId agentId achievedValue").lean(),
  ]);
  const figures = new Map([...saved, ...sales].map(row => [`${row.targetId}:${row.agentId}`, row.achievedValue]));
  const names = new Map(agents.map(agent => [agent.agentId, agent.name]));
  return { success: true, agents, total, page, pages, targets: targets.map(target => {
    const agentProgress = assignedTargetAgents(target, agentId).map(id => ({
      agentId: id, name: names.get(id) || id,
      ...targetAchievement(figures.get(`${target._id}:${id}`) ?? 0, target.targetValue),
    }));
    const progress = summarizeTeamTarget(target, agentProgress);
    return { ...target, editable: target.isActive && !target.endedEarlyAt && target.endDate > now,
      completedAgents: progress.completedAgents, agentProgress, progress,
      ...(agentId && { selectedAgentProgress: agentProgress[0]?.achievedValue ?? 0 }) };
  }) };
});

const validTargetName = name => typeof name === "string" && name.trim() && name.trim().length <= 120;
const validTargetGoal = (type, goal) => Number.isFinite(goal) && goal > 0 && (type === "SALES"
  ? Number.isSafeInteger(Math.round(goal * 100)) && Number(goal.toFixed(2)) === goal : Number.isSafeInteger(goal));

export const createTeamTarget = warehouseHandler(req => {
  const { warehouseId } = req.warehouseScope;
  const { name, type, targetValue, period, agentId = "", requestId } = req.body || {};
  if (!validTargetName(name) || !TEAM_TARGET_TYPES.includes(type) || !PERIODS.includes(period) ||
    !validTargetGoal(type, targetValue) || typeof agentId !== "string" || agentId.length > 80) refuse("Enter a valid team target.");
  return runAdminOperation({ requestId, input: { warehouseId, name, type, targetValue, period, agentId },
    action: "CREATE_TEAM_TARGET", actor: actorOf(req.user), work: async session => {
      await guardTeam(warehouseId, req.user, session, ["canManageTeamTargets"]);
      const assignedAgentIds = await Agent.distinct("agentId", { warehouseId, status: "APPROVED", ...(agentId && { agentId }) }).session(session);
      if (!assignedAgentIds.length) refuse("Choose an assigned agent or add agents to the team first.");
      const startDate = new Date();
      const [target] = await Target.create([{ teamWorkspaceId: warehouseId, name: name.trim(), type,
        targetValue, period, startDate, endDate: windowEnd(startDate, period), assignedAgentIds, rewardAmount: 0 }], { session });
      return { result: { success: true, target }, details: { warehouseId, targetId: target.id, assignedAgentIds } };
    } });
});

const changeTeamTarget = (remove) => warehouseHandler(req => {
  const { warehouseId } = req.warehouseScope;
  const { targetId } = req.params;
  const { name, targetValue, expectedRevision, requestId } = req.body || {};
  if (!mongoose.isObjectIdOrHexString(targetId)) refuse("Team target not found.", 404);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) refuse("Refresh the target and try again.");
  if (!remove && !validTargetName(name)) refuse("Enter a target name of up to 120 characters.");

  return runAdminOperation({ requestId, input: { warehouseId, targetId, expectedRevision, ...(!remove && { name: name.trim(), targetValue }) },
    action: remove ? "DELETE_TEAM_TARGET" : "UPDATE_TEAM_TARGET", actor: actorOf(req.user), work: async session => {
      await guardTeam(warehouseId, req.user, session, ["canManageTeamTargets"]);
      const filter = { _id: targetId, teamWorkspaceId: warehouseId, teamDeletedAt: null };
      const target = await Target.findOne(filter).session(session).lean();
      if (!target) refuse("Team target not found.", 404);
      if ((target.teamRevision ?? 0) !== expectedRevision) refuse("The target changed. Refresh and try again.", 409);
      const now = new Date();
      if (!remove && (!target.isActive || target.endedEarlyAt || target.endDate <= now)) refuse("This target has ended.", 409);
      if (!remove && !validTargetGoal(target.type, targetValue)) refuse("Enter a valid positive goal for this target.");

      // Keep earned progress and the target's original end time for closed targets.
      const change = remove ? { teamDeletedAt: now, isActive: false, ...(target.endDate > now && !target.endedEarlyAt && {
        endedEarlyAt: now, ...(target.startDate <= now && { endDate: now }),
      }) } : { name: name.trim(), targetValue };
      const updated = await Target.findOneAndUpdate(filter, { $set: change, $inc: { teamRevision: 1 } },
        { session, returnDocument: "after", runValidators: true });
      if (!remove && target.type !== "SALES" && targetValue < target.targetValue && target.startDate <= now) await settleTarget(updated, session);
      return { result: { success: true }, details: { warehouseId, targetId,
        before: { name: target.name, targetValue: target.targetValue, endDate: target.endDate }, after: change } };
    } });
});

export const updateTeamTarget = changeTeamTarget(false);
export const deleteTeamTarget = changeTeamTarget(true);
