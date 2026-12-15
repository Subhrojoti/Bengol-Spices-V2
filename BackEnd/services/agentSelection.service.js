import Order from "../models/Order.js";
import { agentMaySignIn } from "../utils/agentAccess.js";
import { restrictTeamFilters } from "./teamScope.service.js";
import { warehouseFilter } from "./warehouseAccess.service.js";

export const agentChoiceFields = "agentId name status accessStatus -_id";
export const assignedAgentId = { $type: "string", $ne: "" };
const historicalStatuses = ["BLOCKED", "RESTRICTED", "DEACTIVATED"];

export function agentChoice(row) {
  const listedStatus = row.accessStatus === "DELETED" || historicalStatuses.includes(row.accessStatus);
  return {
    agentId: row.agentId,
    name: row.name,
    agentStatus: agentMaySignIn(row) ? "ACTIVE" : (listedStatus ? row.accessStatus : "OTHER"),
  };
}

export function agentChoiceFilter(status = "ACTIVE") {
  if (status !== "ACTIVE" && status !== "ALL" && !historicalStatuses.includes(status)) {
    throw Object.assign(new Error("Choose a valid agent status."), { status: 400 });
  }
  if (status === "ACTIVE") {
    return { status: "APPROVED", accessStatus: { $in: ["ACTIVE", null, ""] } };
  }
  return { accessStatus: status === "ALL" ? { $ne: "DELETED" } : status };
}

export async function workspaceAgentScope(scope) {
  const workspace = warehouseFilter(scope?.warehouseId);
  if (restrictTeamFilters(scope)) return workspace;
  const historicalIds = await Order.distinct("agentId", { ...workspace, agentId: assignedAgentId });
  return { $or: [workspace, { agentId: { $in: historicalIds } }] };
}
