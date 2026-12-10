import mongoose from "mongoose";
import Notification from "../models/Notification.js";
import Agent from "../models/Agent.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import { sessionDigest } from "../utils/sessionRevocation.js";

const deviceSchema = new mongoose.Schema({
  token: { type: String, unique: true, required: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, index: true, required: true },
  recipientModel: String, digest: String, version: Number, issuedAt: Date,
  expires: { type: Date, expires: 0 }, registered: Date,
});
const Device = mongoose.model("MobilePushDevice", deviceSchema);

export async function registerDevice(req, res) {
  const model = { AGENT: "Agent", DELIVERY_PARTNER: "DeliveryPartner" }[req.user.role];
  if (!model) return res.sendStatus(403);
  const token = req.body?.token;
  if (typeof token !== "string" || !/^(Expo|Exponent)PushToken\[[\w-]{10,180}\]$/.test(token)) return res.sendStatus(400);
  const owner = { recipientId: req.user._id, recipientModel: model, digest: sessionDigest(req.authToken) };
  const current = await Device.findOne({ token, ...owner }).select("registered").lean();
  await Device.findOneAndUpdate({ token }, { ...owner, registered: current?.registered || new Date(),
    expires: new Date(req.user.exp * 1000), issuedAt: new Date(req.user.iat * 1000),
    version: req.user.sessionVersion || 0 }, { upsert: true });
  return res.sendStatus(204);
}

export async function deliverMobilePush(note, send = fetch) {
  const devices = await Device.find({ recipientId: note.recipientId, recipientModel: note.recipientModel,
    registered: { $lte: note.createdAt }, expires: { $gt: new Date() } }).lean();
  if (!devices.length) return;
  const agent = note.recipientModel === "Agent";
  const account = await (agent ? Agent : DeliveryPartner).findOne({ _id: note.recipientId,
    status: agent ? "APPROVED" : "ACTIVE", ...(agent && { accessStatus: { $nin: ["BLOCKED","DELETED","DEACTIVATED"] } }) })
    .select("sessionVersion passwordChangedAt +revokedSessions").lean();
  if (!account) return;
  const active = devices.filter(d => d.version === (account.sessionVersion || 0) &&
    !(account.passwordChangedAt > new Date(+d.issuedAt + 1000)) &&
    !account.revokedSessions?.some(s => s.digest === d.digest));
  for (let i = 0; i < active.length; i += 100) {
    const batch = active.slice(i, i + 100);
    const rate = note.title === "Catalogue rates updated";
    const messages = batch.map(d => ({ to: d.token, channelId: "updates", sound: "default",
      title: rate ? note.title : "Bengol Spices", body: rate ? "Open your catalogue to see your updated rates." : "You have a new notification. Open the app to view it.",
      collapseId: String(note._id), tag: String(note._id) }));
    const response = await send("https://exp.host/--/api/v2/push/send", { method: "POST",
      headers: { "Content-Type": "application/json", ...(process.env.EXPO_ACCESS_TOKEN && { Authorization: "Bearer " + process.env.EXPO_ACCESS_TOKEN }) },
      signal: AbortSignal.timeout(12000), body: JSON.stringify(messages) });
    if (!response.ok) throw Error("Push service unavailable");
    const { data } = await response.json();
    if (!Array.isArray(data) || data.length !== batch.length) throw Error("Incomplete push response");
    let retry = false;
    for (const [n, ticket] of data.entries()) {
      if (ticket.status === "ok") continue;
      if (ticket.details?.error === "DeviceNotRegistered") await Device.deleteOne({ _id: batch[n]._id, digest: batch[n].digest });
      else retry = true;
    }
    if (retry) throw Error("Push ticket unavailable");
  }
}

export function startPushWorker() {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || mongoose.connection.readyState !== 1) return;
    busy = true;
    try {
      for (let n = 0; n < 100; n++) {
        const lease = new Date(Date.now() + 120000);
        const note = await Notification.findOneAndUpdate({ pushAt: { $lte: new Date() } },
          { $set: { pushAt: lease }, $inc: { pushAttempts: 1 } }, { sort: { pushAt: 1 }, new: true }).select("+pushAttempts").lean();
        if (!note) break;
        let update = { $unset: { pushAt: 1 } };
        try { await deliverMobilePush(note); }
        catch {
          if (note.pushAttempts < 8) update = { $set: { pushAt: new Date(Date.now() + 15000 * 2 ** note.pushAttempts) } };
          else console.warn("Mobile push retries exhausted", String(note._id));
        }
        await Notification.updateOne({ _id: note._id, pushAt: lease }, update);
      }
    } catch { console.warn("Mobile push queue temporarily unavailable"); }
    finally { busy = false; }
  }, 5000);
  timer.unref();
}
