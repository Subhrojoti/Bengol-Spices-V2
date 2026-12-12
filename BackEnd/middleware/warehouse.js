import {
  resolveWarehouseScope,
  warehouseManagementEnabled,
  warehousePermission,
} from "../services/warehouseAccess.service.js";
import { isTeam } from "../services/teamScope.service.js";

export function requireWarehouseManagement(req, res, next) {
  if (warehouseManagementEnabled()) return next();
  return res
    .status(404)
    .json({ success: false, message: "Warehouses are not enabled." });
}

export async function loadWarehouseScope(req, res, next) {
  try {
    req.warehouseScope = await resolveWarehouseScope(
      req.user,
      req.params.warehouseId,
    );
    return next();
  } catch (error) {
    return next(error);
  }
}

export const requireWarehousePermission =
  (...permissions) =>
  (req, res, next) => {
    if (
      permissions.some((permission) =>
        warehousePermission(req.warehouseScope, permission),
      )
    )
      return next();
    return res
      .status(403)
      .json({
        success: false,
        message: "You do not have this permission in the selected warehouse.",
      });
  };

export function requireMainOrderPlacementDuringWarehouseSetup(req, res, next) {
  if (!req.user.warehouseId || isTeam(req.user.warehouseId)) return next();
  return res
    .status(409)
    .json({
      success: false,
      message:
        "Ordering is not available for your assigned warehouse yet. Contact the office.",
    });
}
