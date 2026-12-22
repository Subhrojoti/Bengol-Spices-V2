import Warehouse from "../models/Warehouse.js";
import WarehouseMembership from "../models/WarehouseMembership.js";
import { delegatedTeamActions, isTeam, teamPermissions } from "./teamScope.service.js";

export const warehouseManagementEnabled = () => process.env.WAREHOUSE_MANAGEMENT_ENABLED === "true";
export const warehouseIdPattern = /^WH-[A-F0-9]{16}$/;
export const warehousePermissionKeys = Object.freeze([
  "canViewDashboardSummary", "canViewStores", "canEditStores", "canChangeStoreType", "canReviewStoreChanges", "canTransferStores",
  "canViewAgentAttendance", "canTrackAgentLocations", "canViewDeliveryAttendance", "canTrackDeliveryLocations",
  "canGetAllOrders", "canConfirmOrders", "canCancelOrders", "canAssignDelivery", "canViewDeliveryCodes", "canGetAllDeliveryPartners",
  "canBulkRevealDeliveryCodes", "canExportUnmaskedDeliveryCodes",
  "canViewWarehouseInventory", "canManageWarehouseInventory", "canViewBills", "canSeePaymentInfo", "canVerifyPayments",
  "canExtendDueDates", "canResolvePaymentIssues", "canAssignReturn", "canViewWarehouseReports",
]);

export const warehouseError = (status, message) => Object.assign(new Error(message), { status });
export const warehouseFilter = warehouseId => ({ warehouseId: warehouseId ?? null });
export const warehousePermission = (scope, permission) => scope.admin || scope.permissions?.[permission] === true;

// Cross-workspace office reports use saved order ownership, including for
// former staff. A Main permission alone never grants named warehouse access.
export async function officeOrderScope(user, permission) {
  if (user.role === "ADMIN") return {};
  const ids = await WarehouseMembership.distinct("warehouseId", {
    employee: user.id, active: true, warehouseId: warehouseIdPattern, [`permissions.${permission}`]: true,
  });
  if (user.permissions?.[permission] === true) ids.push(null);
  return { warehouseId: { $in: ids } };
}

// Related records retain the scope of their saved order, even after staff or
// stores transfer. Legacy unlinked records can be retained in office queues.
export const scopedOrderLink = (warehouseId, retainUnlinked = false) => [
  { $lookup: { from: "orders", localField: "orderId", foreignField: "orderId",
    pipeline: [{ $project: { warehouseId: 1 } }], as: "linkedOrder" } },
  { $unwind: { path: "$linkedOrder", preserveNullAndEmptyArrays: retainUnlinked } },
  { $match: { "linkedOrder.warehouseId": warehouseId ?? null } },
];
export const mainOrderLink = ({ retainUnlinked = !warehouseManagementEnabled() } = {}) => scopedOrderLink(null, retainUnlinked);

// Team leaders and named warehouse employees retain their own narrower scopes.
export async function canBrowseTeams(user, session = null) {
  return user.role === "EMPLOYEE" && !user.teamWorkspaceId && user.permissions?.canViewTeamDetails === true &&
    !await WarehouseMembership.exists({ employee: user.id, active: true }).session(session);
}
const viewerPermissions = Object.freeze({
  canViewTeamDetails: true, canViewDashboardSummary: true, canViewTeamMembers: true,
  canGetAllOrders: true, canViewStores: true, canViewBills: true,
  canViewWarehouseReports: true, canViewWarehouseInventory: true,
});

export async function resolveWarehouseScope(user, warehouseId, session = null) {
  if (!warehouseIdPattern.test(warehouseId) && !isTeam(warehouseId)) throw warehouseError(404, "Warehouse not found.");
  const admin = user.role === "ADMIN";
  if (isTeam(warehouseId)) {
    const viewer = await canBrowseTeams(user, session);
    const criteria = admin ? {} : viewer ? { teamLeader: { $exists: true } } : { teamLeader: user.id, status: "ACTIVE" };
    const lookup = Warehouse.findOne({ warehouseId, ...criteria });
    if (viewer) lookup.select("warehouseId name status revision -_id");
    const warehouse = await lookup.session(session).lean();
    if (!warehouse) throw warehouseError(404, "Team not found.");
    if (viewer) return { admin: false, team: true, viewer, warehouseId, warehouse,
      permissions: { ...viewerPermissions, ...delegatedTeamActions(user.permissions) } };
    return { admin, warehouse, warehouseId, team: true, permissions: teamPermissions(warehouse) };
  }
  if (user.teamWorkspaceId) throw warehouseError(403, "Use your team workspace.");
  const grant = !admin && await WarehouseMembership.findOne({ warehouseId, employee: user.id, active: true }).session(session).lean();
  if (!admin && !grant) throw warehouseError(404, "Warehouse not found.");
  const warehouse = await Warehouse.findOne({ warehouseId }).session(session).lean();
  if (!warehouse) throw warehouseError(404, "Warehouse not found.");
  return { admin, warehouse, warehouseId, permissions: grant?.permissions || {} };
}
