import mongoose from "mongoose";
import DeliveryPartner from "../models/DeliveryPartner.js";
import Order from "../models/Order.js";
import GatewayPayment from "../models/GatewayPayment.js";
import DeliveryEvent from "../models/DeliveryEvent.js";
import DispatchMapping from "../models/DispatchMapping.js";
import Notification from "../models/Notification.js";
import { actorOf, refuse, runAdminOperation } from "./adminManagement.service.js";
import { staffRemovalReview, removalBlockers, unresolvedGateway } from "./staffRemovalReview.service.js";
import { guardTeam, isTeam } from "./teamScope.service.js";
import { resolveWarehouseScope, warehousePermission } from "./warehouseAccess.service.js";
import { withStoreLocks } from "./storeOperation.service.js";

const validPartner = id => {
  if (!mongoose.isObjectIdOrHexString(id) || id !== id.toLowerCase()) refuse("Use the delivery partner ID shown in the review.");
};

export async function reviewPartnerRemoval(id) {
  validPartner(id);
  const partner = await DeliveryPartner.findById(id).select("name status").lean();
  if (!partner) refuse("Delivery partner not found.", 404);
  const review = await staffRemovalReview("DELIVERY_PARTNER", id);
  return { ...review, partner };
}

export function changePartnerAccess(id, body, user) {
  validPartner(id);
  const { action, requestId } = body;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!["DEACTIVATE", "REACTIVATE", "DELETE_TEST_ACCOUNT"].includes(action) || !reason || reason.length > 500) {
    refuse("Choose an account action and enter a reason of up to 500 characters.");
  }
  if (action === "DELETE_TEST_ACCOUNT" && (body.confirmIdentifier !== id || body.testDataConfirmed !== true)) {
    refuse("Enter the partner ID and confirm this is a test account.");
  }
  return runAdminOperation({ requestId, input: { id, action, reason }, action: "DELIVERY_PARTNER_ACCESS", actor: actorOf(user),
    context: { sourcePartnerId: id }, work: async session => {
      const partner = await DeliveryPartner.findById(id).select("name status").session(session).lean();
      if (!partner) refuse("Delivery partner not found.", 404);
      const removing = action === "DELETE_TEST_ACCOUNT";
      const restoring = action === "REACTIVATE";
      if (!removing && partner.status !== (restoring ? "INACTIVE" : "ACTIVE")) refuse("This account's status changed. Refresh the review.", 409);
      if (!restoring) {
        const review = await staffRemovalReview("DELIVERY_PARTNER", id, { session });
        if (!review.allowed) refuse(removalBlockers(review).join(" "), 409);
      }
      const status = removing ? "DELETED" : restoring ? "ACTIVE" : "INACTIVE";
      if (removing) {
        await DeliveryPartner.deleteOne({ _id: id }, { session });
        await DispatchMapping.deleteMany({ partnerId: id }, { session });
        await Notification.deleteMany({ recipientModel: "DeliveryPartner", recipientId: id }, { session });
      } else {
        await DeliveryPartner.updateOne({ _id: id }, { $set: { status, isOnline: false },
          $inc: { sessionVersion: 1 }, $unset: { passwordResetToken: "", passwordResetExpires: "" } }, { session });
      }
      return { sourcePartnerId: id, details: { partner: { id, name: partner.name }, reason, from: partner.status, to: status },
        result: { success: true, status, message: removing ? "Test partner account deleted. Business history is retained." : `Delivery partner is now ${status.toLowerCase()}.` } };
    } });
}

export async function releasePartnerOrder(id, orderId, requestId, user) {
  validPartner(id);
  const actor = actorOf(user);
  const current = await Order.findOne({ orderId }).select("consumerId").lean();
  if (!current) refuse("Order not found.", 404);
  return withStoreLocks([current.consumerId], () => runAdminOperation({ requestId, input: { id, orderId }, action: "UNASSIGN_DELIVERY_PARTNER", actor,
    context: { sourcePartnerId: id }, work: async session => {
      const order = await Order.findOne({ orderId, "delivery.partnerId": id, status: { $in: ["ASSIGNED", "CONFIRMED"] } }).session(session).lean();
      if (!order) refuse("The assignment changed or dispatch has started. Refresh and review the order.", 409);
      if (order.warehouseId && user.role !== "ADMIN") {
        const required = ["canGetAllOrders", "canAssignDelivery"];
        if (isTeam(order.warehouseId)) {
          await guardTeam(order.warehouseId, user, session, required);
        } else {
          const scope = await resolveWarehouseScope(user, order.warehouseId, session);
          if (!required.every(permission => warehousePermission(scope, permission))) {
            refuse("You need order and dispatch access in this warehouse to unassign this delivery.", 403);
          }
        }
      }
      if (await GatewayPayment.exists({ orderId, "collectedBy.role": "DELIVERY_PARTNER", "collectedBy.id": id, status: unresolvedGateway }).session(session)) {
        refuse("Resolve the open payment or QR for this order before unassigning it.", 409);
      }
      const partner = await DeliveryPartner.findById(id).select("name").session(session).lean();
      const now = new Date();
      await Order.updateOne({ _id: order._id }, {
        $set: { status: "CONFIRMED" }, $unset: { delivery: "" }, $inc: { revision: 1 },
        $push: { statusHistory: { status: "CONFIRMED", changedAt: now, changedBy: actor },
          assignmentHistory: { previousPartnerId: id, partnerName: partner?.name, at: now, mode: "MANUAL", by: actor } },
      }, { session });
      await DeliveryEvent.create([{ orderId, action: "UNASSIGNED", by: actor, partnerId: id, partnerName: partner?.name,
        note: "Released before dispatch during account review" }], { session });
      return { sourcePartnerId: id, consumerIds: [order.consumerId], details: { orderId },
        result: { success: true, message: "Order unassigned and ready for dispatch." } };
    } }));
}
