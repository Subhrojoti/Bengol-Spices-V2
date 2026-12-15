import { teamSalesReceipts } from "./sales.service.js";

const round = value => Math.round(value * 100) / 100;

export function targetAchievement(achievedValue, goalValue) {
  return {
    achievedValue,
    remainingValue: round(Math.max(0, goalValue - achievedValue)),
    achievementPercent: goalValue > 0 ? round(achievedValue / goalValue * 100) : 0,
    isCompleted: goalValue > 0 && achievedValue >= goalValue,
  };
}

export function assignedTargetAgents(target, agentId) {
  const ids = [...new Set(target.assignedAgentIds || [])];
  return agentId ? ids.filter(id => id === agentId) : ids;
}

export function summarizeTeamTarget(target, agentProgress) {
  const goalValue = target.targetValue * agentProgress.length;
  const achievedValue = round(agentProgress.reduce((sum, row) => sum + row.achievedValue, 0));
  const remainingValue = round(agentProgress.reduce((sum, row) => sum + row.remainingValue, 0));
  return { goalValue: round(goalValue), achievedValue, remainingValue,
    achievementPercent: goalValue > 0 ? round((goalValue - remainingValue) / goalValue * 100) : 0,
    completedAgents: agentProgress.filter(row => row.isCompleted).length };
}

export async function teamSalesProgress(targets, { warehouseId, now, agentId, includeEnded = false }) {
  const windows = targets
    .filter(target => target.type === "SALES" && (includeEnded || (target.isActive && target.endDate > now)))
    .map(target => ({
      target, from: target.startDate, to: new Date(Math.min(+now, +target.endDate, +(target.endedEarlyAt ?? target.endDate))),
      members: assignedTargetAgents(target, agentId),
    }))
    .filter(window => window.from < window.to && window.members.length)
    .sort((a, b) => a.from - b.from);

  // Batch overlapping windows and leave gaps out of the historical ledger scan.
  const groups = [];
  for (const window of windows) {
    const last = groups.at(-1);
    if (!last || last.to < window.from) groups.push({ from: window.from, to: window.to, windows: [window] });
    else {
      last.windows.push(window);
      if (window.to > last.to) last.to = window.to;
    }
  }

  const progress = [];
  for (const { from, to, windows: batch } of groups) {
    const receipts = await teamSalesReceipts({ from, to, warehouseId, agentIds: [...new Set(batch.flatMap(window => window.members))] });
    const byAgent = new Map();
    for (const receipt of receipts) {
      if (!byAgent.has(receipt.agentId)) byAgent.set(receipt.agentId, []);
      byAgent.get(receipt.agentId).push(receipt);
    }
    for (const window of batch) {
      for (const id of window.members) {
        const paid = (byAgent.get(id) || []).reduce((total, receipt) =>
          receipt.placedAt >= window.from && receipt.placedAt < window.to &&
          receipt.countedOn >= window.from && receipt.countedOn < window.to ? total + receipt.amount : total, 0);
        progress.push({ agentId: id, targetId: String(window.target._id), earnedAmount: 0,
          ...targetAchievement(round(paid), window.target.targetValue) });
      }
    }
  }
  return progress;
}
