interface PacketLine {
  uom: string;
  quantity: number;
  packetsPerChain?: number;
}

export function orderPacketCount(lines: PacketLine[]): number | null {
  let total = 0;
  for (const { uom, quantity, packetsPerChain } of lines) {
    const unit = uom?.trim().toLowerCase();
    if ((unit !== "packet" && unit !== "chain") || quantity === 0) continue;
    const packets = unit === "chain" ? packetsPerChain ?? 0 : 1;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(packets) || packets < 1) return null;
    total += quantity * packets;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

export function orderMinimumProblem(requiredPackets: number, packetCount: number | null) {
  if (requiredPackets === 0) return "";
  if (packetCount === null) return "Check the packet and chain quantities or ask the office to check the chain size.";
  const remaining = requiredPackets - packetCount;
  return remaining > 0
    ? `Minimum order quantity is ${requiredPackets} packets. Please add ${remaining} more ${remaining === 1 ? "packet" : "packets"} to continue.`
    : "";
}
