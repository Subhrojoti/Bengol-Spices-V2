import { quantityWithUnit } from "./uom";

export const SALES_QUANTITY_FIELDS = [
  ["soldQuantity", "Sold quantity"], ["deliveredQuantity", "Delivered quantity"],
  ["returnedQuantity", "Returned quantity"], ["netDeliveredQuantity", "Net delivered quantity"],
];

const numberText = value => value.toLocaleString("en-IN", { maximumFractionDigits: 6 });
const label = (quantity, uom) => uom ? quantityWithUnit(numberText(quantity), uom) : `${numberText(quantity)} (unit unrecorded)`;

export function salesQuantityLabels(row, metric, packetEquivalent = false) {
  if (!Array.isArray(row?.quantitiesByUnit)) {
    if (metric !== "soldQuantity") return ["—"];
    if (row?.quantityByUnit?.length) return row.quantityByUnit.map(unit => label(unit.quantity, unit.uom));
    return row?.uom ? [label(Number(row.quantity || 0), row.uom)] : ["—"];
  }
  const quantities = row.quantitiesByUnit.filter(unit => unit[metric] > 0);
  const captions = [];
  // Aggregate views may combine known packet equivalents. A legacy chain
  // without its saved size and weight or volume each stay in their own unit.
  let packets = 0, usedChain = false;
  for (const unit of quantities) {
    const quantity = unit[metric];
    if (packetEquivalent && (unit.uom === "packet" || unit.uom === "chain" && unit.packetsPerChain)) {
      packets += quantity * (unit.uom === "chain" ? unit.packetsPerChain : 1);
      usedChain ||= unit.uom === "chain";
      continue;
    }
    captions.push(unit.uom === "chain"
      ? `${label(quantity, unit.uom)} (${unit.packetsPerChain ? `${unit.packetsPerChain} packets/chain` : "size unrecorded"})`
      : label(quantity, unit.uom));
  }
  if (packets > 0) captions.unshift(usedChain ? `${numberText(packets)} packet-equivalent` : label(packets, "packet"));
  return captions.length ? captions : [row.uom ? label(0, row.uom) : "0"];
}
