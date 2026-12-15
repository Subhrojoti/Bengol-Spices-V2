import mongoose from "mongoose";
import Agent from "../models/Agent.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import { dayRange, isDateKey } from "../utils/salesTarget.js";

const invalid = message => Object.assign(new Error(message), { status: 400 });

export const teamPartnerRoster = warehouseId => DeliveryPartner.find({ warehouseId })
  .select("name status").sort({ name: 1, _id: 1 }).lean();

export async function teamPartnerId(warehouseId, value) {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^[0-9a-f]{24}$/i.test(value) ||
    !await DeliveryPartner.exists({ _id: value, warehouseId })) {
    throw invalid("Choose a delivery partner currently assigned to this team.");
  }
  return new mongoose.Types.ObjectId(value);
}

export async function teamAgentId(warehouseId, value) {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 80 || !await Agent.exists({ agentId: value, warehouseId })) {
    throw invalid("Choose an agent currently assigned to this team.");
  }
  return value;
}

export function teamDateWindow({ from, to }) {
  if ((from !== undefined && !isDateKey(from)) || (to !== undefined && !isDateKey(to)) || (from && to && from > to)) {
    throw invalid("Choose a valid start and end date (India time).");
  }
  return from || to ? {
    ...(from && { $gte: dayRange(from).start }),
    ...(to && { $lt: dayRange(to).end }),
  } : null;
}
