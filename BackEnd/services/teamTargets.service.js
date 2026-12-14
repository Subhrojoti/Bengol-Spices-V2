import { teamSalesReceipts } from "./sales.service.js";

export async function teamSalesProgress(targets, { warehouseId, now, agentId }) {
  const salesTargets = targets.filter(target => target.type === "SALES" && target.isActive &&
    target.startDate <= now && target.endDate > now);
  if (!salesTargets.length) return [];

  const from = salesTargets.reduce((first, target) => target.startDate < first ? target.startDate : first, now);
  const agentIds = agentId ? [agentId] : [...new Set(salesTargets.flatMap(target => target.assignedAgentIds))];
  const receipts = await teamSalesReceipts({ from, to: now, agentIds, warehouseId });
  const byAgent = new Map();
  for (const receipt of receipts) {
    if (!byAgent.has(receipt.agentId)) byAgent.set(receipt.agentId, []);
    byAgent.get(receipt.agentId).push(receipt);
  }

  return salesTargets.flatMap(target => (agentId ? [agentId] : target.assignedAgentIds).map(id => {
    const paid = (byAgent.get(id) || []).reduce((total, receipt) =>
      receipt.placedAt >= target.startDate && receipt.countedOn >= target.startDate ? total + receipt.amount : total, 0);
    const achievedValue = Math.round(paid * 100) / 100;
    return { agentId: id, targetId: String(target._id), achievedValue, isCompleted: achievedValue >= target.targetValue, earnedAmount: 0 };
  }));
}
