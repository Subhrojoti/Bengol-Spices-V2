import mongoose from "mongoose";
import Agent from "../models/Agent.js";
import { AgentDuty, AgentDutyLogin, AgentDutyPosition } from "../models/AgentDuty.js";
import WarehouseMembership from "../models/WarehouseMembership.js";
import { agentMaySignIn } from "../utils/agentAccess.js";
import { distanceInMetres, toPoint } from "../utils/geo.js";
import { dateKeyOf, dayRange } from "../utils/salesTarget.js";
import { warehouseFilter, warehousePermission } from "../services/warehouseAccess.service.js";
import { COUNTS_AS_COLLECTED } from "../utils/paymentVerification.js";
import { teamPartnerRoster } from "../services/teamFilters.service.js";

const DAY = 86_400_000;
const MAX_ACCURACY = 75;
const sampleSeconds = () => {
  const seconds = Number(process.env.AGENT_DUTY_SAMPLE_SECONDS);
  return Number.isInteger(seconds) && seconds >= 60 && seconds <= 600 ? seconds : 120;
};
const locationDays = () => {
  const days = Number(process.env.AGENT_DUTY_LOCATION_DAYS);
  return Number.isInteger(days) && days >= 1 && days <= 90 ? days : 30;
};
const retentionStart = () => new Date(Date.now() - locationDays() * DAY);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const handle = work => async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  try { return res.json({ success: true, ...await work(req, res) }); }
  catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    return next(error);
  }
};
const deviceOf = req => {
  const device = req.get("x-duty-device");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(device || "")) fail(400, "Invalid duty device.");
  return device;
};
const readTimestamp = value => Number.isSafeInteger(value) && value > 0 && value <= Date.now() + 15_000 ? new Date(value) : null;
const readFix = fix => {
  const coordinates = toPoint(fix);
  const capturedAt = readTimestamp(fix?.capturedAt);
  if (!coordinates || !capturedAt || fix.mocked === true || typeof fix.accuracy !== "number" ||
      !Number.isFinite(fix.accuracy) || fix.accuracy <= 0 || fix.accuracy > MAX_ACCURACY) return null;
  return { ...coordinates, capturedAt, accuracy: fix.accuracy };
};
const publicShift = (shift, deviceId) => shift && ({
  id: String(shift._id), agentId: shift.agentId, warehouseId: shift.warehouseId,
  startedAt: shift.startedAt, endedAt: shift.endedAt ?? null, open: shift.open,
  ...(deviceId && { onThisDevice: shift.deviceId === deviceId }),
});
const position = row => row && ({
  latitude: row.latitude, longitude: row.longitude, accuracy: row.accuracy, capturedAt: row.capturedAt,
});
const pointRow = (fix, shiftId) => ({ ...fix, shiftId, expiresAt: new Date(+fix.capturedAt + locationDays() * DAY) });
const currentShift = agentId => AgentDuty.findOne({ agentId, open: true }).select("+deviceId").lean();

export const getAgentDuty = handle(async req => {
  const deviceId = deviceOf(req);
  const shift = await currentShift(req.user.agentId);
  const last = shift && await AgentDutyPosition.findOne({ shiftId: shift._id, capturedAt: { $gte: retentionStart() }, expiresAt: { $gt: new Date() } })
    .sort({ capturedAt: -1 }).lean();
  return { agentId: req.user.agentId, shift: publicShift(shift, deviceId), lastLocation: position(last), intervalSeconds: sampleSeconds(),
    warehouseChanged: Boolean(shift && (shift.warehouseId ?? null) !== (req.user.warehouseId ?? null)) };
});

export const startAgentDuty = handle(async req => {
  const deviceId = deviceOf(req);
  const fix = readFix(req.body?.location);
  if (!fix || +fix.capturedAt < Date.now() - 90_000) fail(400, "A fresh GPS fix within 75 metres is required to start duty.");
  await Promise.all([AgentDuty.init(), AgentDutyPosition.init()]);
  const agentId = req.user.agentId;
  const result = await mongoose.connection.transaction(async session => {
    const active = await AgentDuty.findOne({ agentId, open: true }).select("+deviceId").session(session).lean();
    if (active) return active;
    const [shift] = await AgentDuty.create([{ agentId, deviceId, warehouseId: req.user.warehouseId,
      startedAt: new Date(), open: true }], { session });
    await AgentDutyPosition.create([pointRow(fix, shift._id)], { session });
    return shift;
  }).catch(error => {
    if (error.code === 11000) return currentShift(agentId);
    throw error;
  });
  if (!result || result.deviceId !== deviceId) fail(409, "Duty is already active on another device.");
  return { shift: publicShift(result, deviceId), intervalSeconds: sampleSeconds() };
});

const ownedShift = req => {
  if (!/^[0-9a-f]{24}$/i.test(req.params.shiftId || "")) fail(404, "Duty session not found.");
  return { _id: req.params.shiftId, agentId: req.user.agentId, deviceId: deviceOf(req) };
};

export const recordAgentDutyLocations = handle(async req => {
  const key = ownedShift(req);
  const raw = req.body?.locations;
  if (!Array.isArray(raw) || !raw.length || raw.length > 40) fail(400, "Send between 1 and 40 duty locations.");
  const shift = await AgentDuty.findOne(key).lean();
  if (!shift) fail(404, "Duty session not found.");
  if ((shift.warehouseId ?? null) !== (req.user.warehouseId ?? null)) fail(409, "Your warehouse has changed. End this shift before starting another.");
  const accepted = raw.map(readFix).filter(fix => fix && fix.capturedAt >= shift.startedAt &&
    (!shift.endedAt || fix.capturedAt <= shift.endedAt) && +fix.capturedAt >= +retentionStart());
  if (accepted.length) {
    // Serialise with clock-out. Only GPS captured up to the effective end is
    // retained, including valid queued points sent after connectivity returns.
    await mongoose.connection.transaction(async session => {
      const fresh = await AgentDuty.findOne(key).session(session).lean();
      if (!fresh) fail(404, "Duty session not found.");
      const within = accepted.filter(fix => !fresh.endedAt || fix.capturedAt <= fresh.endedAt);
      const unique = [...new Map(within.map(fix => [+fix.capturedAt, fix])).values()];
      if (unique.length) {
        await AgentDuty.updateOne({ _id: fresh._id }, { $inc: { positionBatches: 1 } }, { session });
        await AgentDutyPosition.bulkWrite(unique.map(fix => ({ updateOne: {
          filter: { shiftId: fresh._id, capturedAt: fix.capturedAt }, update: { $setOnInsert: pointRow(fix, fresh._id) }, upsert: true,
        } })), { session });
      }
    });
  }
  return {};
});

export const endAgentDuty = handle(async req => {
  const key = ownedShift(req);
  const end = readTimestamp(req.body?.endedAt);
  if (!end) fail(400, "Invalid clock-out time.");
  const shift = await mongoose.connection.transaction(async session => {
    const current = await AgentDuty.findOne(key).session(session).lean();
    if (!current) fail(404, "Duty session not found.");
    if (!current.open) return current;
    if (end < current.startedAt) fail(400, "Clock-out time must follow clock-in.");
    const receivedAt = new Date();
    const last = await AgentDutyPosition.findOne({ shiftId: current._id, capturedAt: { $lte: receivedAt } })
      .sort({ capturedAt: -1 }).session(session).lean();
    // A delayed clock-out cannot be backdated before a recorded GPS fix.
    const endedAt = new Date(Math.min(+receivedAt, Math.max(+end, last ? +last.capturedAt : +end)));
    const closed = await AgentDuty.findOneAndUpdate({ ...key, open: true },
      { $set: { endedAt, endRecordedAt: receivedAt, open: false } }, { session, new: true }).lean();
    await AgentDutyPosition.deleteMany({ shiftId: current._id, capturedAt: { $gt: endedAt } }).session(session);
    const fix = readFix(req.body?.location);
    if (fix && fix.capturedAt >= current.startedAt && fix.capturedAt <= endedAt &&
        +endedAt - +fix.capturedAt <= 90_000 && fix.capturedAt >= retentionStart()) {
      await AgentDutyPosition.updateOne({ shiftId: current._id, capturedAt: fix.capturedAt },
        { $setOnInsert: pointRow(fix, current._id) }, { session, upsert: true });
    }
    return closed;
  });
  return { shift: publicShift(shift) };
});

function reportRange(query) {
  const today = dateKeyOf(new Date());
  const from = query.from || today;
  const to = query.to || today;
  for (const date of [from, to]) {
    if (typeof date !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(date) || dateKeyOf(dayRange(date).start) !== date) fail(400, "Choose valid report dates.");
  }
  const { start } = dayRange(from);
  const { end } = dayRange(to);
  if (end <= start || +end - +start > 31 * DAY) fail(400, "Choose a report period between 1 and 31 days.");
  return { start, end };
}

function reportRow(shift, { start, end }) {
  const daily = [];
  if (shift.endedAt) {
    const last = Math.min(+shift.endedAt, +end);
    for (let cursor = Math.max(+shift.startedAt, +start); cursor < last;) {
      const date = dateKeyOf(new Date(cursor));
      const until = Math.min(last, +dayRange(date).end);
      daily.push({ date, seconds: Math.floor((until - cursor) / 1000) });
      cursor = until;
    }
  }
  return { ...publicShift(shift), daily, seconds: daily.reduce((sum, row) => sum + row.seconds, 0) };
}

const rangeFilter = (range, status) => ({
  ...(status === "on" ? { open: true } : status === "off" ? { open: false } : {}),
  startedAt: { $lt: range.end },
  $or: [{ open: true }, { endedAt: { $gte: range.start } }],
});

export const getAgentDutyHistory = handle(async req => {
  const range = reportRange(req.query);
  const [shifts, logins] = await Promise.all([
    AgentDuty.find({ agentId: req.user.agentId, ...rangeFilter(range) }).sort({ startedAt: -1 }).limit(100).lean(),
    AgentDutyLogin.find({ agentId: req.user.agentId, date: { $gte: dateKeyOf(range.start), $lt: dateKeyOf(range.end) } })
      .select("date firstAt lastAt -_id").sort({ date: -1 }).lean(),
  ]);
  return { shifts: shifts.map(shift => reportRow(shift, range)), logins };
});

const namesInScope = (req, filter = {}) => Agent.find({ ...filter, ...warehouseFilter(req.warehouseScope?.warehouseId) })
  .select("agentId name status accessStatus").lean();

export const getTeamMemberLocations = handle(async req => {
  const { warehouseId } = req.warehouseScope;
  const now = new Date();
  const [agents, partners] = await Promise.all([namesInScope(req, { agentId: { $type: "string", $ne: "" } }), teamPartnerRoster(warehouseId)]);
  const visible = agents.filter(agentMaySignIn).map(agent => agent.agentId);
  const latest = await AgentDuty.aggregate([
    { $match: { warehouseId, agentId: { $in: visible } } },
    { $sort: { open: -1, startedAt: -1, _id: -1 } },
    { $group: { _id: "$agentId", shift: { $first: "$_id" }, open: { $first: "$open" } } },
    { $lookup: { from: AgentDutyPosition.collection.name, localField: "shift", foreignField: "shiftId", as: "points",
      pipeline: [
        { $match: { capturedAt: { $gte: retentionStart() }, expiresAt: { $gt: now } } },
        { $sort: { capturedAt: -1 } }, { $limit: 1 },
        { $project: { latitude: 1, longitude: 1, accuracy: 1, capturedAt: 1 } },
      ],
    } },
  ]);
  const shifts = new Map(latest.map(shift => [shift._id, shift]));
  const liveAfter = +now - Math.max(300, sampleSeconds() * 3) * 1000;
  const members = agents.map(agent => {
    const shift = shifts.get(agent.agentId);
    const lastLocation = position(shift?.points[0]) || null;
    return { id: agent.agentId, name: agent.name, role: "AGENT",
      availability: !agentMaySignIn(agent) ? "INACTIVE" : shift?.open ? "ON_DUTY" : "OFF_DUTY",
      locationState: lastLocation ? (shift.open && +lastLocation.capturedAt >= liveAfter ? "LIVE" : "LAST_KNOWN") : "UNAVAILABLE",
      lastLocation };
  });
  for (const partner of partners) {
    members.push({ id: String(partner._id), name: partner.name, role: "DELIVERY_PARTNER", lastLocation: null,
      availability: partner.status === "ACTIVE" ? "ACTIVE_ACCOUNT" : "INACTIVE", locationState: "NOT_TRACKED" });
  }
  return { members: members.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), observedAt: now };
});
const canTrack = req => req.warehouseScope
  ? warehousePermission(req.warehouseScope, "canTrackAgentLocations")
  : req.user.role === "ADMIN" || req.user.permissions?.canTrackAgentLocations === true;
async function requireDutyScope(req) {
  if (!req.warehouseScope && req.user.role === "EMPLOYEE" &&
      await WarehouseMembership.exists({ employee: req.user.id, active: true })) {
    fail(403, "Open Attendance & Live Tracking inside your assigned warehouse.");
  }
}

async function activitiesOf(shifts, range, warehouseId) {
  if (!shifts.length) return new Map();
  const scope = warehouseFilter(warehouseId);
  const duringShift = { $expr: { $and: [{ $gte: ["$createdAt", "$$from"] }, { $lt: ["$createdAt", "$$to"] }] } };
  const window = { from: { $max: ["$startedAt", range.start] }, to: { $min: [{ $ifNull: ["$endedAt", new Date()] }, range.end] } };
  const rows = await AgentDuty.aggregate([
    { $match: { _id: { $in: shifts.map(shift => shift._id) }, ...scope } },
    { $lookup: { from: "orders", localField: "agentId", foreignField: "agentId", let: window,
      pipeline: [{ $match: { ...scope, ...duringShift } }, { $count: "count" }], as: "orders" } },
    { $lookup: { from: "payments", localField: "agentId", foreignField: "collectedBy.id", let: window, pipeline: [
      { $match: { "collectedBy.role": "AGENT", ...COUNTS_AS_COLLECTED, ...duringShift } },
      { $lookup: { from: "orders", localField: "orderId", foreignField: "orderId",
        pipeline: [{ $match: scope }, { $project: { _id: 1 } }], as: "parent" } },
      { $match: { "parent.0": { $exists: true } } },
      { $count: "count" },
    ], as: "collections" } },
    { $project: { orders: { $ifNull: [{ $first: "$orders.count" }, 0] },
      collections: { $ifNull: [{ $first: "$collections.count" }, 0] } } },
  ]);
  return new Map(rows.map(row => [String(row._id), { orders: row.orders, collections: row.collections }]));
}

export const getOfficeAgentDuty = handle(async req => {
  await requireDutyScope(req);
  const range = reportRange(req.query);
  const { agentId, status } = req.query;
  if (agentId !== undefined && (typeof agentId !== "string" || agentId.length > 50)) fail(400, "Invalid agent.");
  if (status !== undefined && !["on", "off"].includes(status)) fail(400, "Invalid duty status.");
  const rawPage = req.query.page ?? "1";
  if (typeof rawPage !== "string" || !/^[1-9]\d{0,4}$/.test(rawPage)) fail(400, "Invalid page.");
  const page = Number(rawPage), size = 30;
  const agents = await namesInScope(req, agentId ? { agentId } : {});
  const labels = new Map(agents.map(agent => [agent.agentId, agent]));
  const filter = { ...warehouseFilter(req.warehouseScope?.warehouseId), agentId: { $in: [...labels.keys()] }, ...rangeFilter(range, status) };
  const [shifts, total] = await Promise.all([
    AgentDuty.find(filter).sort({ open: -1, startedAt: -1, _id: -1 }).skip((page - 1) * size).limit(size).lean(),
    AgentDuty.countDocuments(filter),
  ]);
  const visibleIds = shifts.filter(shift => agentMaySignIn(labels.get(shift.agentId))).map(shift => shift._id);
  const recent = canTrack(req) ? await AgentDutyPosition.aggregate([
    { $match: { shiftId: { $in: visibleIds }, capturedAt: { $gte: retentionStart() }, expiresAt: { $gt: new Date() } } },
    { $sort: { shiftId: 1, capturedAt: -1 } },
    { $group: { _id: "$shiftId", last: { $first: "$$ROOT" } } },
  ]) : [];
  const locations = new Map(recent.map(item => [String(item._id), position(item.last)]));
  const activity = await activitiesOf(shifts, range, req.warehouseScope?.warehouseId);
  const shiftAgents = [...new Set(shifts.map(shift => shift.agentId))];
  const logins = shiftAgents.length ? await AgentDutyLogin.find({ ...warehouseFilter(req.warehouseScope?.warehouseId),
    agentId: { $in: shiftAgents }, date: { $gte: dateKeyOf(range.start), $lt: dateKeyOf(range.end) },
  }).select("date agentId firstAt lastAt -_id").lean() : [];
  const loginByDay = new Map(logins.map(login => [`${login.agentId}:${login.date}`, login]));
  return { page, total, pages: Math.max(1, Math.ceil(total / size)), canTrack: canTrack(req), intervalSeconds: sampleSeconds(),
    agents: agents.map(agent => ({ id: agent.agentId, name: agent.name })).sort((a, b) => a.name.localeCompare(b.name)),
    shifts: shifts.map(shift => ({ ...reportRow(shift, range), name: labels.get(shift.agentId).name,
      login: loginByDay.get(`${shift.agentId}:${dateKeyOf(shift.startedAt)}`) || null,
      activity: activity.get(String(shift._id)),
      lastLocation: locations.get(String(shift._id)) || null })) };
});

export const getOfficeAgentDutyTrack = handle(async req => {
  await requireDutyScope(req);
  if (!canTrack(req)) fail(403, "You do not have permission to view precise locations.");
  if (!/^[0-9a-f]{24}$/i.test(req.params.shiftId || "")) fail(404, "Duty session not found.");
  const shift = await AgentDuty.findOne({ _id: req.params.shiftId, ...warehouseFilter(req.warehouseScope?.warehouseId) }).lean();
  if (!shift || !(await namesInScope(req, { agentId: shift.agentId })).length) fail(404, "Duty session not found.");
  const rows = await AgentDutyPosition.find({ shiftId: shift._id, capturedAt: { $gte: retentionStart() }, expiresAt: { $gt: new Date() } })
    .sort({ capturedAt: -1 }).limit(1501).lean();
  const truncated = rows.length > 1500;
  const points = rows.slice(0, 1500).reverse().map(position);
  const maxGap = Math.max(600, sampleSeconds() * 3);
  const segments = [];
  let metres = 0;
  for (const [index, point] of points.entries()) {
    const previous = points[index - 1];
    const seconds = previous ? (+point.capturedAt - +previous.capturedAt) / 1000 : 0;
    const distance = previous ? distanceInMetres(previous, point) : 0;
    if (!previous || seconds <= 0 || seconds > maxGap || distance / seconds > 45) segments.push([index]);
    else {
      segments.at(-1).push(index);
      if (distance > Math.max(point.accuracy, previous.accuracy)) metres += distance;
    }
  }
  return { shift: publicShift(shift), points, segments, metres: Math.round(metres), truncated };
});
