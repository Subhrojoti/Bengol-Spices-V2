import Order from "../models/Order.js";
import mongoose from "mongoose";
import DeliveryPartner from "../models/DeliveryPartner.js";
import Payment from "../models/Payment.js";
import GatewayPayment from "../models/GatewayPayment.js";
import { razorpayInstance } from "../config/razorpay.js";
import { applyDuePayment, beginGatewayPayment, markGatewayPayment, respondToClaimedGatewayPayment, settleGatewayPaymentFailure, withLock } from "../services/payment.service.js";
import { closeUnpaidDueQr, findUnresolvedDueQr, unresolvedDueQr } from "../services/dueQr.service.js";
import { withStoreLocks } from "../services/storeOperation.service.js";
import { partnerCollectionFilter } from "../services/partnerDeliveryRead.service.js";

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const qrId = value => typeof value === "string" && /^qr_[A-Za-z0-9]{6,60}$/.test(value);
const deliveryQrKey = id => ({ key: `qr:${id}`, purpose: "ORDER_DUE", "collectedBy.role": "DELIVERY_PARTNER" });
const ownedRecord = async req => {
  if (!qrId(req.params.qrCodeId)) fail(404, "QR code not found");
  const record = await GatewayPayment.findOne({
    ...deliveryQrKey(req.params.qrCodeId),
    orderId: req.params.orderId,
    "collectedBy.id": String(req.user.id),
  }).lean();
  if (!record) fail(404, "QR code not found");
  return record;
};
const fetchOwnedQr = async record => {
  const qr = await razorpayInstance.qrCode.fetch(record.qrCodeId);
  if (qr.id !== record.qrCodeId || qr.notes?.purpose !== "delivery_due_payment" || qr.notes?.collectorId !== record.collectedBy.id || qr.notes?.collectorRole !== "DELIVERY_PARTNER" || qr.notes?.orderId !== record.orderId || qr.notes?.agentId !== record.agentId) fail(404, "QR code not found");
  if (!Number.isSafeInteger(qr.payments_amount_received) || qr.payments_amount_received < 0) fail(503, "Could not confirm the QR payment status. Retry this QR before collecting again.");
  return qr;
};
const alreadySettled = record => ["APPLIED", "REFUNDED", "REFUND_FAILED", "RESOLVED"].includes(record.status);
const unresolved = ["QR_OPEN", "PROCESSING", "FAILED", "REFUND_FAILED"];
const deliveryQrFilter = orderId => ({ orderId, purpose: "ORDER_DUE", "collectedBy.role": "DELIVERY_PARTNER", status: { $in: unresolved } });
const paid = qr => qr.status === "closed" && Number.isSafeInteger(qr.payment_amount) && qr.payment_amount >= 100 && qr.payments_amount_received >= qr.payment_amount;
const publicQr = record => ({ qrCodeId: record.qrCodeId, imageUrl: record.qrImageUrl, amount: record.amount, closeBy: record.qrCloseBy });

async function refreshExpiredQr(record) {
  if (record?.status !== "QR_OPEN" || !Number.isFinite(record.qrCloseBy) || record.qrCloseBy * 1000 > Date.now()) return false;
  try { return await closeUnpaidDueQr(record, await fetchOwnedQr(record)); }
  catch { return false; } // Keep the reservation when Razorpay is unavailable.
}
const handle = (work, gatewayMessage = "Could not reach the payment gateway. Retry this QR; do not collect again.") => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try { await work(req, res); }
  catch (error) {
    res.status(error.status || 503).json({ success: false, message: error.status ? error.message : gatewayMessage });
  }
};

export const createDeliveryQr = handle(async (req, res) => {
  // A saved assignment remains collectible after a Main/Team move.
  const order = await Order.findOne({ orderId: req.params.orderId,
    ...partnerCollectionFilter(req.user.id, req.user.warehouseId),
  }).lean();
  if (!order) fail(404, "Order not found or no longer assigned to you");
  const raw = req.body?.amount;
  if (!["string", "number"].includes(typeof raw) || !/^\d+(?:\.\d{1,2})?$/.test(String(raw))) fail(400, "Enter a valid amount with at most two decimal places");
  const amount = Math.round(Number(raw) * 100) / 100;
  if (!Number.isFinite(order.dueAmount) || !Number.isFinite(amount) || amount < 1 || amount > order.dueAmount + 0.005) fail(400, "QR payments must be at least ₹1 and cannot exceed the outstanding balance");
  const locked = await withLock(`delivery-qr:${order.orderId}`, async () => {
    const pending = await findUnresolvedDueQr(order.orderId);
    if (pending) {
      if (pending.collectedBy?.role !== "DELIVERY_PARTNER" || pending.collectedBy.id !== String(req.user.id)) fail(409, "Another collector has an unresolved QR for this order. Ask the office to close or resolve it first.");
      return { ...publicQr(pending), reused: true };
    }
    const qr = await razorpayInstance.qrCode.create({ type: "upi_qr", usage: "single_use", fixed_amount: true,
      name: `Delivery payment ${order.orderId}`.slice(0, 80), payment_amount: Math.round(amount * 100),
      description: `Payment for ${order.orderId}`, close_by: Math.floor(Date.now() / 1000) + 20 * 60,
      notes: { purpose: "delivery_due_payment", orderId: order.orderId, agentId: order.agentId, collectorId: String(req.user.id), collectorRole: "DELIVERY_PARTNER" },
    });
    try {
      await mongoose.connection.transaction(async session => {
        const partner = await DeliveryPartner.updateOne({ _id: req.user.id, status: "ACTIVE", sessionVersion: req.user.sessionVersion ?? { $in: [null, 0] } },
          { $inc: { activityVersion: 1 } }, { session, timestamps: false });
        if (!partner.matchedCount) fail(409, "Your account access changed. Sign in again before collecting payment.");
        await GatewayPayment.create([{ key: `qr:${qr.id}`, purpose: "ORDER_DUE", status: "QR_OPEN", agentId: order.agentId, orderId: order.orderId,
          amount, qrCodeId: qr.id, qrImageUrl: qr.image_url, qrCloseBy: qr.close_by, collectedBy: { id: String(req.user.id), role: "DELIVERY_PARTNER" } }], { session });
      });
    } catch (error) { await razorpayInstance.qrCode.close(qr.id).catch(() => {}); throw error; }
    return { qrCodeId: qr.id, imageUrl: qr.image_url, amount, closeBy: qr.close_by };
  });
  if (locked.busy) fail(409, "A QR is being prepared for this order. Wait briefly and retry.");
  res.json({ success: true, ...locked.value });
}, "Could not generate a UPI QR. Retry before asking the customer to pay.");
export const recoverDeliveryQr = handle(async (req, res) => {
  const filter = deliveryQrFilter(req.params.orderId);
  const record = await GatewayPayment.findOne({ ...filter, "collectedBy.id": String(req.user.id) }).sort({ createdAt: -1 }).lean();
  if (record) return res.json({ success: true, qr: await refreshExpiredQr(record) ? null : publicQr(record) });

  // Only the current assignee may reconcile an abandoned QR. The previous
  // partner's QR image and payment data are never returned to this device.
  const expired = await GatewayPayment.findOne({ ...unresolvedDueQr(req.params.orderId), status: "QR_OPEN", qrCloseBy: { $lte: Math.floor(Date.now() / 1000) } }).sort({ createdAt: -1 }).lean();
  if (expired && await Order.exists({ orderId: req.params.orderId,
    ...partnerCollectionFilter(req.user.id, req.user.warehouseId) })) await findUnresolvedDueQr(req.params.orderId);
  res.json({ success: true, qr: null });
});
export const deliveryQrStatus = handle(async (req, res) => {
  const record = await ownedRecord(req);
  if (alreadySettled(record)) return res.json({ success: true, paid: record.status === "APPLIED", hasFunds: true, closed: true, amountReceived: record.amount });
  const qr = await fetchOwnedQr(record);
  const hasFunds = qr.payments_amount_received > 0;
  const closed = hasFunds ? qr.status === "closed" : await closeUnpaidDueQr(record, qr);
  res.json({ success: true, paid: paid(qr), hasFunds, closed, awaitingSettlement: qr.status === "closed" && !closed, amountReceived: qr.payments_amount_received / 100 });
});
export const closeDeliveryQr = handle(async (req, res) => {
  const record = await ownedRecord(req);
  if (alreadySettled(record)) return res.json({ success: true, paid: true, closed: true });
  let qr = await fetchOwnedQr(record);
  if (qr.status !== "closed") { await razorpayInstance.qrCode.close(qr.id); qr = await fetchOwnedQr(record); }
  // Retain the saved attempt if any money arrived while closing: verification
  // must finish before another method/QR is offered.
  const hasFunds = qr.payments_amount_received > 0;
  res.json({ success: true, closed: hasFunds ? qr.status === "closed" : await closeUnpaidDueQr(record, qr), paid: hasFunds });
});
async function settleDeliveryQr(record) {
  if (alreadySettled(record)) return { record };
  const qr = await fetchOwnedQr(record);
  if (!paid(qr) || qr.type !== "upi_qr" || qr.usage !== "single_use" || qr.fixed_amount !== true) fail(400, "This UPI QR has not been paid yet");
  const { items } = await razorpayInstance.qrCode.fetchAllPayments(qr.id, { count: 100 });
  const captured = Array.isArray(items) && items.filter(payment => payment.status === "captured");
  const payment = captured?.[0];
  const { amount, orderId, collectedBy } = record;
  if (!payment || items.length >= 100 || captured.length !== 1 || !/^pay_[A-Za-z0-9]{6,60}$/.test(payment.id) ||
    payment.currency !== "INR" || payment.method !== "upi" || payment.amount !== qr.payment_amount ||
    qr.payments_amount_received !== qr.payment_amount || qr.payment_amount !== Math.round(amount * 100)) {
    fail(409, "Gateway settlement is not confirmed yet. Retry this same QR; do not collect again.");
  }
  const began = await beginGatewayPayment(record.key, { purpose: "ORDER_DUE", agentId: record.agentId, orderId, amount, qrCodeId: qr.id, razorpayPaymentIds: [payment.id], collectedBy });
  if (began.record?.orderId !== orderId) fail(409, "This QR was already associated with another order. Contact the office.");
  if (!began.ok) return { record: began.record };
  const claim = began.record;
  // Creation records are claimed in place; persist captured-payment references
  // before applying/refunding so failed application remains recoverable.
  try {
    claim.razorpayPaymentIds = [payment.id];
    await markGatewayPayment(claim, { razorpayPaymentIds: claim.razorpayPaymentIds });
    const previous = await Payment.findOne({ $or: [{ razorpayOrderId: qr.id }, { razorpayPaymentId: payment.id }] }).lean();
    if (previous) {
      if (previous.orderId !== orderId || previous.amount !== amount || previous.collectedBy?.id !== collectedBy.id ||
        previous.collectedBy?.role !== "DELIVERY_PARTNER" || previous.razorpayOrderId !== qr.id || previous.razorpayPaymentId !== payment.id) fail(409, "This gateway payment needs office review");
      await markGatewayPayment(claim, { status: "APPLIED" });
      return { record: { status: "APPLIED", orderId } };
    }
    const partner = await DeliveryPartner.findById(collectedBy.id).select("name").lean();
    const applied = await applyDuePayment({ orderId, amount, method: "RAZORPAY", gatewayVerified: true,
      razorpayOrderId: qr.id, razorpayPaymentId: payment.id, note: "Gateway-confirmed delivery UPI QR",
      collector: { id: collectedBy.id, role: "DELIVERY_PARTNER", name: partner?.name || "" },
      nextPaymentMode: mode => mode === "CASH" ? "MIXED" : mode,
    });
    if (!applied.ok) return { failure: await settleGatewayPaymentFailure(claim, applied) };
    await markGatewayPayment(claim, { status: "APPLIED" });
    return { order: applied.order };
  } catch (error) {
    await markGatewayPayment(claim, { status: "FAILED", failureReason: "Delivery QR recording failed; retry the same QR" });
    return { failure: { status: error.status || 500, body: { success: false, retryable: true, message: "Payment was received but could not be recorded. Retry this same QR; do not collect again." } } };
  }
}

export const verifyDeliveryQr = handle(async (req, res) => {
  const { order, record, failure } = await settleDeliveryQr(await ownedRecord(req));
  if (failure) return res.status(failure.status).json(failure.body);
  if (record?.status === "RESOLVED") return res.status(409).json({ success: false, terminal: true, message: "The office settled this QR. Refresh the outstanding balance before collecting again." });
  if (record) return respondToClaimedGatewayPayment(res, record);
  res.json({ success: true, message: "UPI QR payment verified and recorded", paidAmount: order.paidAmount, dueAmount: order.dueAmount });
});

export async function settleDeliveryQrNotification(id) {
  if (!qrId(id)) return;
  const record = await GatewayPayment.findOne(deliveryQrKey(id)).lean();
  if (!record || alreadySettled(record)) return;
  const order = await Order.findOne({ orderId: record.orderId }).select("consumerId").lean();
  const settle = async () => {
    const current = await GatewayPayment.findById(record._id).lean();
    if (!current) return;
    const result = await settleDeliveryQr(current);
    if (result.failure?.body.retryable || result.record?.status === "PROCESSING") fail(503, "Delivery QR settlement pending");
  };
  if (order?.consumerId) await withStoreLocks([order.consumerId], settle);
  else await settle();
}
