import DeliveryPartner from "../models/DeliveryPartner.js";
import { teamIdPattern } from "./teamScope.service.js";

export const assignmentPartnerScope = warehouseId => ({
  warehouseId: warehouseId ?? { $in: [null, teamIdPattern] },
});

// Use in the same transaction as assignment. A concurrent cleanup deletes this
// row, forcing one transaction to retry and recheck account availability.
export const guardPartnerAssignment = async (partnerId, session, warehouseId = null, { allowTeamForMain = false } = {}) => {
  const scope = allowTeamForMain ? assignmentPartnerScope(warehouseId) : { warehouseId };
  const result = await DeliveryPartner.updateOne({ _id: partnerId, status: "ACTIVE", ...scope }, { $inc: { activityVersion: 1 } }, { session, timestamps: false });
  if (!result.matchedCount) throw Object.assign(new Error("Delivery partner is no longer available. Refresh and choose an active partner."), { status: 409 });
};
