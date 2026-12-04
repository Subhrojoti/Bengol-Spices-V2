import AggregateOrderMinimum from "../models/AggregateOrderMinimum.js";
import { STORE_TYPES } from "../utils/pricing.js";
import { normalizeUnit } from "../utils/uom.js";

export const AGGREGATE_SETTINGS_ID = "global";
export async function readAggregateSettings(session = null) {
  const config = await AggregateOrderMinimum.findById(AGGREGATE_SETTINGS_ID).select("-_id -__v").session(session).lean();
  return config ?? {
    enabled: false, mode: "COMMON", common: 0, revision: 0,
    byStoreType: Object.fromEntries(STORE_TYPES.map(type => [type, 0])),
  };
}

export async function requiredOrderPackets(storeType, session = null) {
  const config = await readAggregateSettings(session);
  if (!config.enabled) return 0;
  return (config.mode === "COMMON" ? config.common : config.byStoreType[storeType]) ?? 0;
}

export function assertAggregateMinimum(minimum, lines) {
  if (minimum === 0) return;
  const refuse = message => { throw Object.assign(new Error(message), { status: 400, expose: true, preflight: true }); };
  let total = 0;
  for (const { uom, quantity, packetsPerChain, name } of lines) {
    const unit = normalizeUnit(uom);
    if (unit !== "packet" && unit !== "chain") continue;
    const packets = unit === "chain" ? packetsPerChain : 1;
    if (!Number.isSafeInteger(quantity) || quantity < 1) refuse(`${name}: enter a whole number of ${unit}s.`);
    if (!Number.isSafeInteger(packets) || packets < 1) refuse(`${name}: packets per chain are missing or invalid. Ask the office to correct the product.`);
    total += quantity * packets;
    if (!Number.isSafeInteger(total)) refuse("The cart's packet count is too large.");
  }
  if (total < minimum) {
    const remaining = minimum - total;
    refuse(`Minimum order quantity is ${minimum} packets. Please add ${remaining} more ${remaining === 1 ? "packet" : "packets"} to continue.`);
  }
}
