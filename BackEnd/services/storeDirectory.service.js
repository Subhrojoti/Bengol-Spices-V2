import Agent from "../models/Agent.js";
import Store from "../models/store.js";
import StoreChangeRequest from "../models/StoreChangeRequest.js";
import { assignmentFilter, managerOf } from "./storeAccess.service.js";
import { STORE_TYPES } from "../utils/pricing.js";

const literal = value => new RegExp(value.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
const term = value => typeof value === "string" && !!value.trim();

export async function storeDirectoryFilter(input, session = null, registrationOnly = false) {
  const clauses = [];
  if (term(input.search)) {
    const pattern = literal(input.search);
    const fields = registrationOnly ? ["consumerId", "storeName"] : ["consumerId", "storeName", "ownerName", "phone"];
    clauses.push({ $or: fields.map(key => ({ [key]: pattern })) });
  }
  if (term(input.location)) {
    const pattern = literal(input.location);
    clauses.push({ $or: ["state", "city", "street", "pincode"].map(key => ({ [`address.${key}`]: pattern })) });
  }
  if (term(input.creator)) clauses.push({ registeredBy: input.creator.trim() });
  const manager = input.manager ?? input.agentId;
  if (term(manager)) clauses.push(assignmentFilter(manager.trim()));
  if (["ACTIVE", "INACTIVE"].includes(input.status)) clauses.push({ status: input.status });
  if (STORE_TYPES.includes(input.storeType)) clauses.push({ storeType: input.storeType });
  if (["YES", "NO"].includes(input.pending)) {
    const ids = await StoreChangeRequest.distinct("consumerId", { status: "PENDING" }).session(session);
    clauses.push({ consumerId: { [input.pending === "YES" ? "$in" : "$nin"]: ids } });
  }
  return clauses.length ? { $and: clauses } : {};
}

export async function readStoreDirectory(input, full = false, scope = null, registrationOnly = false) {
  const filters = await storeDirectoryFilter(input, null, registrationOnly);
  const filter = scope ? { $and: [filters, scope] } : filters;
  const total = await Store.countDocuments(filter);
  const pageSize = full ? 25 : 100;
  const pages = Math.ceil(total / pageSize);
  const page = Math.min(Math.max(1, Number.parseInt(input.page, 10) || 1), Math.max(1, pages));
  const projection = "consumerId storeName registeredBy currentAgentId status ownershipVersion";
  const fields = full ? `${projection} ownerName phone address storeType gstNumber image.url location createdAt detailsVersion`
    : `${projection} address.city`;
  const stores = await Store.find(filter).select(fields).sort({ consumerId: 1, _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean();
  const agents = await Agent.find({ agentId: { $in: [...new Set(stores.flatMap(store => [store.registeredBy, managerOf(store)]))] } })
    .select("agentId name").lean();
  const names = new Map(agents.map(agent => [agent.agentId, agent.name]));
  const pending = full ? new Set(await StoreChangeRequest.distinct("consumerId", {
    status: "PENDING", consumerId: { $in: stores.map(store => store.consumerId) },
  })) : null;
  return { success: true, total, pages, page, stores: stores.map(store => {
    const currentAgentId = managerOf(store);
    return { ...store, currentAgentId, assignedAgentName: names.get(currentAgentId) || currentAgentId,
      creatorName: names.get(store.registeredBy) || store.registeredBy,
      ...(pending && { pendingRequest: pending.has(store.consumerId) }) };
  }) };
}
