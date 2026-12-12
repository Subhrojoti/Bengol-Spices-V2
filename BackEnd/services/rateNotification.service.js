import Agent from "../models/Agent.js";
import Notification from "../models/Notification.js";

export async function notifyAgentRates(message, session, agentId, warehouseId) {
  const filter = { status: "APPROVED", accessStatus: { $nin: ["BLOCKED", "DEACTIVATED", "DELETED"] },
    ...(agentId && { agentId }), ...(warehouseId && { warehouseId }) };
  const agents = Agent.find(filter).select("agentId").session(session).lean().cursor();
  let batch = [];
  for await (const agent of agents) {
    batch.push({ title: "Catalogue rates updated", message, recipientId: agent._id,
      recipientModel: "Agent", recipientCode: agent.agentId, type: "SYSTEM" });
    if (batch.length === 200) {
      await Notification.insertMany(batch, { session });
      batch = [];
    }
  }
  if (batch.length) await Notification.insertMany(batch, { session });
}
