import mongoose from "mongoose";
import Agent from "../models/Agent.js";
import { productSales } from "../services/sales.service.js";
import { warehousePermission } from "../services/warehouseAccess.service.js";
import { restrictTeamFilters, teamAgentRoster, validateTeamAgentFilters } from "../services/teamScope.service.js";
import { agentChoice, agentChoiceFields, agentChoiceFilter, assignedAgentId, workspaceAgentScope } from "../services/agentSelection.service.js";
import {
  dateKeyOf,
  dayRange,
  isDateKey,
  monthKeyOf,
  monthRange,
} from "../utils/salesTarget.js";

const refuse = (res, message, status = 400) =>
  res.status(status).json({ success: false, message });

const MAX_DAYS = 800;

/* The period a report covers. from and to are Indian calendar dates and
   both are included; with neither, it is the running month to date. Returns
   { from, to, start, end } with [start, end) as instants, or { error }. */
const readRange = (query) => {
  const today = dateKeyOf(new Date());

  const to = query.to === undefined ? today : query.to;
  const from =
    query.from === undefined ? `${monthKeyOf(new Date())}-01` : query.from;

  if (!isDateKey(from) || !isDateKey(to)) {
    return { error: "from and to must be dates written as YYYY-MM-DD" };
  }
  if (from > to) return { error: "The start date is after the end date" };

  const start = dayRange(from).start;
  const end = dayRange(to).end;

  if ((end - start) / 86400000 > MAX_DAYS) {
    return { error: "Choose a period of two years or less" };
  }

  return { from, to, start, end };
};

const readGroupBy = (value) =>
  ["day", "week", "month"].includes(value) ? value : null;

/* =====================================================
   OFFICE: PRODUCT-WISE SALES

   Three figures per product, kept apart: what was ORDERED in the period
   (quantity and order value), what was COLLECTED in the period, and what
   is still OUTSTANDING on those orders. See services/sales.service.js.

   One agent with ?agentId= or several with ?agentIds=A,B. ?productId= narrows the
   totals, the trend and the per-agent split to one product.
   ?groupBy=day|week|month sets the steps of the trend.
===================================================== */
export const getProductSales = async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const scope = req.warehouseScope;
    const warehouseId = scope?.warehouseId ?? null;
    const history = req.query.view === "MEMBER_HISTORY";
    if (req.query.view !== undefined && !["WORKSPACE", "MEMBER_HISTORY"].includes(req.query.view)) {
      return refuse(res, "Choose a valid sales view.");
    }
    if (history && (!scope?.team || !warehousePermission(scope, "canViewTeamOrderHistory"))) {
      return refuse(res, "You do not have access to team member sales history.", 403);
    }

    const range = readRange(req.query);
    if (range.error) return refuse(res, range.error);

    const { agentIds: multiple, agentId: single } = req.query;
    if ((single !== undefined && typeof single !== "string") ||
      (multiple !== undefined && (typeof multiple !== "string" || single !== undefined))) {
      return refuse(res, "Choose one agent filter.");
    }
    const agentIds = multiple === undefined ? (single?.trim() ? [single.trim()] : [])
      : [...new Set(multiple.split(",").map(id => id.trim()))];
    if (agentIds.length > 200 || agentIds.some(id => !id || id.length > 80)) {
      return refuse(res, "Choose up to 200 valid agent IDs.");
    }
    const agentId = agentIds.length === 1 ? agentIds[0] : null;

    const productId =
      typeof req.query.productId === "string" && req.query.productId.trim()
        ? req.query.productId.trim()
        : null;

    if (productId && !mongoose.isValidObjectId(productId)) {
      return refuse(res, "Not a valid product");
    }

    const groupBy =
      req.query.groupBy === undefined ? "day" : readGroupBy(req.query.groupBy);
    if (!groupBy) return refuse(res, "groupBy must be day, week or month");

    const rosterOnly = history || restrictTeamFilters(scope);
    const roster = rosterOnly ? await teamAgentRoster(warehouseId, true) : null;
    try {
      validateTeamAgentFilters(roster, ...agentIds);
    } catch (error) {
      return res.status(400).json({ success: false, message: error.message, code: "TEAM_AGENT_FILTER", agentOptions: roster.map(agentChoice) });
    }
    const [data, agentOptions] = await Promise.all([productSales({
      from: range.start,
      to: range.end,
      agentIds,
      productId,
      groupBy,
      // The business view shows who sold it; one agent's view has no need
      withAgents: !agentId,
      withUnsold: !warehouseId,
      warehouseId,
      memberHistoryIds: history ? (agentIds.length ? agentIds : roster.map(agent => agent.agentId)) : null,
    }), roster ?? workspaceAgentScope(scope).then(agentScope => Agent.find({
      ...agentScope, ...agentChoiceFilter("ALL"), agentId: assignedAgentId,
    }).select(agentChoiceFields).sort({ name: 1, agentId: 1 }).lean())]);

    return res.json({
      success: true,
      from: range.from,
      to: range.to,
      agentId,
      agentIds,
      agentOptions: agentOptions.filter(agent => agent.accessStatus !== "DELETED").map(agentChoice),
      view: history ? "MEMBER_HISTORY" : "WORKSPACE",
      productId,
      groupBy,
      data,
    });
  } catch (error) {
    console.error("PRODUCT SALES ERROR:", error);
    return refuse(res, "Failed to load product sales", 500);
  }
};

/* =====================================================
   AGENT: MY PRODUCT-WISE SALES

   Only ever the signed-in agent's own orders: the agent ID is taken from
   the login and anything in the request that names another agent is
   ignored. ?month=YYYY-MM, or ?from=&to=; the running month otherwise.
===================================================== */
export const getMyProductSales = async (req, res) => {
  try {
    let range;

    if (req.query.month !== undefined) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.month))) {
        return refuse(res, "Month must be written as YYYY-MM");
      }

      const { start, end } = monthRange(req.query.month);
      range = {
        from: `${req.query.month}-01`,
        to: dateKeyOf(new Date(end.getTime() - 1)),
        start,
        end,
      };
    } else {
      range = readRange(req.query);
      if (range.error) return refuse(res, range.error);
    }

    const data = await productSales({
      from: range.start,
      to: range.end,
      agentId: req.user.agentId,
      warehouseId: req.user.warehouseId ?? null,
      groupBy: "day",
      withAgents: false,
      // An agent sees what they have not sold too: that is the point
      withUnsold: true,
      withReconciliation: false,
    });

    return res.json({
      success: true,
      from: range.from,
      to: range.to,
      data: { totals: data.totals, products: data.products },
    });
  } catch (error) {
    console.error("MY PRODUCT SALES ERROR:", error);
    return refuse(res, "Failed to load your product sales", 500);
  }
};
