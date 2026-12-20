import mongoose from "mongoose";
import Order from "../models/Order.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import DispatchMapping from "../models/DispatchMapping.js";
import { assignmentPartnerScope, guardPartnerAssignment } from "./deliveryPartnerActivity.service.js";
import { actorOf, recordDeliveryEvent } from "./deliveryTrail.service.js";
import { createInvoiceFromOrder, regenerateInvoicePDF } from "./invoice.service.js";
import { createNotification } from "./notification.service.js";
import { warehouseFilter } from "./warehouseAccess.service.js";
import { guardTeam } from "./teamScope.service.js";

const stop = (status, message, skipped = false) => Object.assign(new Error(message), { status, confirmationSkipped: skipped });

export async function confirmPlacedOrder({ orderId, user, expectedRevision, warehouseId = null, saveResult, uploadTimeout }) {
  if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) throw stop(400, "Invalid order revision");
  const scope = warehouseFilter(warehouseId);
  const order = await Order.findOne({ orderId, ...scope }).lean();
  if (!order) throw stop(404, "Order not found", true);
  if (order.status !== "PLACED") throw stop(400, "Only PLACED orders can be confirmed", true);
  if (expectedRevision !== undefined && (order.revision || 0) !== expectedRevision) {
    throw stop(409, "The order changed after it was reviewed. Review it again before confirming.", true);
  }

  const actor = await actorOf(user);
  const now = new Date();
  const { confirmed, invoice, assignment, partner, existingPartner } = await mongoose.connection.transaction(async session => {
    await guardTeam(warehouseId, user, session, ["canGetAllOrders", "canConfirmOrders"]);
    // Re-read rules on transaction retries after a team or roster change.
    const eligiblePartner = id => id ? DeliveryPartner.findOne({ _id: id, status: "ACTIVE", ...assignmentPartnerScope(warehouseId) })
      .select("name").session(session).lean() : null;
    const existingPartner = await eligiblePartner(order.delivery?.partnerId);
    const mapping = !existingPartner && await DispatchMapping.findOne({ agentId: order.agentId, ...scope, enabled: { $ne: false } })
      .select("partnerId").session(session).lean();
    const partner = existingPartner || await eligiblePartner(mapping?.partnerId);
    const assignment = { assigned: Boolean(partner), partnerId: partner?._id || null,
      warning: partner ? null : "Order confirmed without a delivery partner. Assign an active partner in Dispatch." };
    if (partner) await guardPartnerAssignment(partner._id, session, warehouseId, { allowTeamForMain: true });
    const confirmed = await Order.findOneAndUpdate({ _id: order._id, ...scope, status: "PLACED",
      ...(expectedRevision !== undefined && { revision: expectedRevision === 0 ? { $in: [0, null] } : expectedRevision }),
    }, {
      $set: { status: partner ? "ASSIGNED" : "CONFIRMED", ...(partner && !existingPartner && {
        "delivery.partnerId": partner._id, "delivery.assignedAt": now, "delivery.assignedBy": actor.id,
      }) },
      ...(!partner && order.delivery?.partnerId && { $unset: { "delivery.partnerId": "", "delivery.assignedAt": "", "delivery.assignedBy": "" } }),
      $push: {
        statusHistory: { $each: [{ status: "CONFIRMED", changedAt: now, changedBy: { id: actor.id, role: actor.role } },
          ...(partner ? [{ status: "ASSIGNED", changedAt: now, changedBy: { id: actor.id, role: actor.role } }] : [])] },
        ...(partner && !existingPartner && { assignmentHistory: { partnerId: partner._id, previousPartnerId: order.delivery?.partnerId || undefined,
          partnerName: partner.name, at: now, mode: "AUTO", by: actor } }),
      },
    }, { returnDocument: "after", session });
    if (!confirmed) throw stop(409, "This order was changed a moment ago. Refresh to see where it stands.", true);
    const invoice = confirmed.invoicePolicy === "ON_CONFIRMATION"
      ? await createInvoiceFromOrder(confirmed, { session, generatePdf: false, throwOnError: true }) : null;
    if (saveResult) await saveResult(session, assignment);
    return { confirmed, invoice, assignment, partner, existingPartner };
  });

  if (invoice && !invoice.pdfUrl) await regenerateInvoicePDF(invoice, confirmed, { uploadTimeout });
  if (partner && !existingPartner) {
    await recordDeliveryEvent({ orderId, action: "ASSIGNED", by: actor, partnerId: partner._id, partnerName: partner.name, note: "Assigned on order confirmation" });
    await createNotification({ title: "New Order Assigned", message: `You have a new order (${orderId}) assigned`, recipientId: partner._id,
      recipientModel: "DeliveryPartner", meta: { orderId } }).catch(error => console.error("AUTO ASSIGN NOTIFICATION ERROR:", error.message));
  }
  return { success: true, message: "Order confirmed successfully", statusHistory: confirmed.statusHistory, assignment };
}
