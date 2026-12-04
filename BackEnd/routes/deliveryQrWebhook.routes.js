import crypto from "node:crypto";
import express from "express";
import { settleDeliveryQrNotification } from "../controllers/deliveryQr.controller.js";

const router = express.Router();

router.post("/delivery-qr", express.raw({ type: "application/json", limit: "32kb", inflate: false }), async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const secret = process.env.RAZORPAY_DELIVERY_QR_WEBHOOK_SECRET?.trim();
  if (!secret) return res.sendStatus(503);

  const signature = req.get("x-razorpay-signature");
  if (!Buffer.isBuffer(req.body) || !/^[a-f0-9]{64}$/i.test(signature || "")) return res.sendStatus(401);
  const expected = crypto.createHmac("sha256", secret).update(req.body).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(signature, "hex"))) return res.sendStatus(401);

  let event;
  try { event = JSON.parse(req.body); }
  catch { return res.sendStatus(400); }
  if (event?.event !== "qr_code.credited") return res.sendStatus(204);
  const id = event.payload?.qr_code?.entity?.id;
  if (typeof id !== "string" || !id) return res.sendStatus(400);

  try {
    // The event is a trigger. The settlement service reads payment evidence
    // from Razorpay and binds it to the attempt already saved for this order.
    await settleDeliveryQrNotification(id);
    return res.sendStatus(204);
  } catch {
    // A capture can arrive before the QR/payment APIs agree. Let Razorpay
    // retry healthy signed events while a payment is pending or a lock is held.
    return res.sendStatus(503);
  }
});

export default router;
