import AgentSalesLocation from "../models/AgentSalesLocation.js";
import { coverageForState, normalizePincode } from "../utils/salesLocation.js";

export async function storeCoverage(agentId, stores, session = null, reserve = false) {
  const locations = await AgentSalesLocation.find({ agentId }).select("state pincodes").session(session).lean();
  const used = new Set();
  const uncovered = stores.filter(store => {
    const pincode = normalizePincode(store.address?.pincode);
    if (!/^\d{6}$/.test(pincode)) return true;
    const match = coverageForState(locations, store.address?.state)
      .find(location => location.pincodes?.some(pin => normalizePincode(pin) === pincode));
    if (match) used.add(String(match._id));
    return !match;
  });
  // Conflict with concurrent edits to the coverage used by this transaction.
  if (reserve && used.size && !uncovered.length) {
    await AgentSalesLocation.updateMany({ _id: { $in: [...used] } }, { $inc: { coverageUseVersion: 1 } }, { session, timestamps: false });
  }
  return uncovered;
}
