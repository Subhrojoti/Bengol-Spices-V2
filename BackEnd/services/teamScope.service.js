import Warehouse from "../models/Warehouse.js";
import WarehouseStock from "../models/WarehouseStock.js";
import TeamRate from "../models/TeamRate.js";

export const teamIdPattern = /^TM-[A-F0-9]{16}$/;
export const isTeam = id => typeof id === "string" && teamIdPattern.test(id);

// An existing partner assignment survives Main/Team moves. Named warehouse
// boundaries still apply. Callers must also verify the saved partner identity.
export const partnerWorkScope = warehouseId => ({
  warehouseId: !warehouseId || isTeam(warehouseId) ? { $in: [null, teamIdPattern] } : warehouseId,
});

export const canContinuePartnerWork = (currentWorkspace, orderWorkspace) =>
  (currentWorkspace ?? null) === (orderWorkspace ?? null) ||
  ((!currentWorkspace || isTeam(currentWorkspace)) && (!orderWorkspace || isTeam(orderWorkspace)));

export const teamPermissions = team => ({
  canViewDashboardSummary: true,
  canViewStores: true,
  canGetAllOrders: true,
  canConfirmOrders: true,
  canCancelOrders: true,
  canAssignDelivery: true,
  canViewBills: true,
  canViewWarehouseReports: true,
  canViewWarehouseInventory: true,
  canVerifyPayments: team.teamCashVerification === true,
});

// Serialize mutations against leader replacement and roster/rate changes.
export async function guardTeam(warehouseId, user, session, verifyCash = false) {
  if (!isTeam(warehouseId)) return;
  const filter = { warehouseId, status: "ACTIVE" };
  if (user?.role === "EMPLOYEE") {
    filter.teamLeader = user.id;
    if (verifyCash) filter.teamCashVerification = true;
  }
  const result = await Warehouse.updateOne(filter, { $inc: { teamWriteVersion: 1 } }, { session, timestamps: false });
  if (!result.matchedCount) throw Object.assign(new Error("Team access changed. Reload and try again."), { status: 409, expose: true });
}

export async function teamStock(warehouseId, products, session = null) {
  if (!isTeam(warehouseId)) return products;
  const rows = await WarehouseStock.find({ warehouseId, product: { $in: products.map(product => product._id) } }).session(session).lean();
  const stock = new Map(rows.map(row => [String(row.product), row.available]));
  return products.map(product => ({ ...product, stock: stock.get(String(product._id)) ?? 0 }));
}

export async function teamRates(warehouseId, agentId, session = null) {
  if (!isTeam(warehouseId)) return new Map();
  const rows = await TeamRate.find({ warehouseId, agentId: { $in: ["", agentId] } }).sort({ agentId: 1 }).session(session).lean();
  const overrides = new Map();
  for (const row of rows) {
    const key = String(row.product);
    overrides.set(key, { ...overrides.get(key), ...row.prices });
  }
  return overrides;
}

export function mergeRates(base, overrides) {
  const result = new Map(base);
  for (const [key, prices] of overrides) result.set(key, { ...result.get(key), ...prices });
  return result;
}
