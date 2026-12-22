import Warehouse from "../models/Warehouse.js";
import WarehouseStock from "../models/WarehouseStock.js";
import TeamRate from "../models/TeamRate.js";
import Agent from "../models/Agent.js";
import Employee from "../models/Employee.js";
import WarehouseMembership from "../models/WarehouseMembership.js";

export const teamIdPattern = /^TM-[A-F0-9]{16}$/;
export const isTeam = id => typeof id === "string" && teamIdPattern.test(id);

export const teamAgentRoster = (warehouseId, withStatus = false) => Agent.find({ warehouseId, agentId: { $type: "string", $ne: "" } })
  .select(withStatus ? "agentId name status accessStatus -_id" : "agentId name -_id").sort({ name: 1, agentId: 1 }).lean();

export const restrictTeamFilters = scope => Boolean(scope?.team && !scope.admin && !scope.viewer);

export function teamHistoryView(scope, view) {
  if (view === undefined || view === "WORKSPACE") return false;
  if (view !== "MEMBER_HISTORY") throw Object.assign(new Error("Choose a valid team data view."), { status: 400 });
  if (!scope?.team || !(scope.admin || scope.permissions?.canViewTeamOrderHistory === true)) {
    throw Object.assign(new Error("You do not have access to team member history."), { status: 403 });
  }
  return true;
}

export function validateTeamAgentFilters(roster, ...filters) {
  const selected = filters.filter(value => typeof value === "string" && value.trim());
  if (!roster || selected.every(value => roster.some(agent => agent.agentId === value.trim()))) return;
  throw Object.assign(new Error("Choose agents currently assigned to this team."), { status: 400 });
}

// An existing partner assignment survives Main/Team moves. Named warehouse
// boundaries still apply. Callers must also verify the saved partner identity.
export const partnerWorkScope = warehouseId => ({
  warehouseId: !warehouseId || isTeam(warehouseId) ? { $in: [null, teamIdPattern] } : warehouseId,
});

export const canContinuePartnerWork = (currentWorkspace, orderWorkspace) =>
  (currentWorkspace ?? null) === (orderWorkspace ?? null) ||
  ((!currentWorkspace || isTeam(currentWorkspace)) && (!orderWorkspace || isTeam(orderWorkspace)));

// Keep existing teams working until Admin saves their explicit grants.
export const defaultTeamGrants = Object.freeze({
  canViewDashboardSummary: true,
  canViewStores: true,
  canGetAllOrders: true,
  canViewDeliveryCodes: false,
  canBulkRevealDeliveryCodes: false,
  canExportUnmaskedDeliveryCodes: false,
  canTrackAgentLocations: false,
  canViewAgentAttendance: false,
  canViewDeliveryAttendance: false,
  canTrackDeliveryLocations: false,
  canViewTeamOrderHistory: false,
  canModifyTeamOrderHistory: false,
  canViewTeamMembers: true,
  canConfirmOrders: true,
  canCancelOrders: true,
  canAssignDelivery: true,
  canViewBills: true,
  canViewWarehouseReports: true,
  canViewWarehouseInventory: true,
  canManageTeamRates: true,
  canManageTeamTargets: true,
});

export const teamPermissions = team => ({
  ...Object.fromEntries(Object.entries(defaultTeamGrants).map(([key, enabled]) =>
    [key, team.teamGrants == null ? enabled : team.teamGrants[key] === true])),
  canVerifyPayments: team.teamCashVerification === true,
  canViewTeamOrderHistory: team.teamGrants?.canViewTeamOrderHistory === true || team.teamGrants?.canModifyTeamOrderHistory === true,
});

const officeOrderGrants = ["canConfirmOrders", "canAssignDelivery", "canCancelOrders",
  "canViewDeliveryCodes", "canBulkRevealDeliveryCodes", "canExportUnmaskedDeliveryCodes"];

export function delegatedTeamActions(permissions) {
  if (!permissions?.canViewTeamDetails || !permissions.canOperateTeamOrders) return {};
  return Object.fromEntries(officeOrderGrants.map(key => [key, permissions[key] === true]));
}

// Serialize mutations against leader replacement and roster/rate changes.
export async function guardTeam(warehouseId, user, session, required = []) {
  if (!isTeam(warehouseId)) return;
  const filter = { warehouseId, status: "ACTIVE" };
  const employee = user?.role === "EMPLOYEE";
  const office = employee && !user.teamWorkspaceId && user.permissions?.canOperateTeamOrders &&
    required.includes("canGetAllOrders") && required.some(key => officeOrderGrants.includes(key));
  if (office) {
    const staff = await Employee.findOne({ _id: user.id, status: "ACTIVE" }).select("permissions").session(session).lean();
    const actions = delegatedTeamActions(staff?.permissions);
    if (required.some(key => key !== "canGetAllOrders" && !actions[key]) ||
        await WarehouseMembership.exists({ employee: user.id, active: true }).session(session) ||
        await Warehouse.exists({ teamLeader: user.id }).session(session)) {
      throw Object.assign(new Error("Team access changed. Refresh and try again."), { status: 403 });
    }
  } else if (employee) filter.teamLeader = user.id;
  const team = await Warehouse.findOneAndUpdate(filter, { $inc: { teamWriteVersion: 1 } }, { session, timestamps: false })
    .select("teamGrants teamCashVerification").lean();
  if (!team) throw Object.assign(new Error("Team access changed. Reload and try again."), { status: 409, expose: true });
  if (employee && !office) {
    const permissions = teamPermissions(team);
    if (required.some(key => permissions[key] !== true)) {
      throw Object.assign(new Error("You do not have this permission in the selected team."), { status: 403, expose: true });
    }
  }
}

export async function teamStock(warehouseId, products, session = null) {
  if (!isTeam(warehouseId)) return products;
  const rows = await WarehouseStock.find({ warehouseId, product: { $in: products.map(product => product._id) } }).session(session).lean();
  const stock = new Map(rows.map(row => [String(row.product), row.available]));
  return products.map(product => ({ ...product, stock: stock.get(String(product._id)) ?? 0 }));
}

export async function teamRateLayers(warehouseId, agentId, { session = null, productIds } = {}) {
  const team = new Map(), individual = new Map();
  if (!isTeam(warehouseId) || productIds?.length === 0) return { team, individual };
  const rows = await TeamRate.find({ warehouseId, agentId: { $in: agentId ? ["", agentId] : [""] },
    ...(productIds && { product: { $in: productIds } }) }).select("agentId product prices").session(session).lean();
  for (const row of rows) {
    (row.agentId ? individual : team).set(String(row.product), row.prices);
  }
  return { team, individual };
}

export async function teamRates(warehouseId, agentId, session = null) {
  const { team, individual } = await teamRateLayers(warehouseId, agentId, { session });
  return mergeRates(team, individual);
}

export function mergeRates(base, overrides) {
  const result = new Map(base);
  for (const [key, prices] of overrides) result.set(key, { ...result.get(key), ...prices });
  return result;
}
