import Agent from "../models/Agent.js";
import Order from "../models/Order.js";
import { canContinuePartnerWork, partnerWorkScope } from "./teamScope.service.js";

export const partnerCollectionFilter = (partnerId, warehouseId) => ({
  "delivery.partnerId": partnerId,
  $or: [{ status: "DELIVERED" }, {
    status: { $in: ["ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"] }, ...partnerWorkScope(warehouseId),
  }],
});

// Callers have already scoped active work to the authenticated partner.
// Shared Main/team stops need the storefront photo, never the live contact record.
export async function populatePartnerStores(orders, warehouseId, { activeAssignment = false } = {}) {
  const current = [];
  for (const order of orders) {
    if ((order.warehouseId ?? null) === warehouseId ||
        (activeAssignment && canContinuePartnerWork(warehouseId, order.warehouseId))) {
      current.push(order);
    } else {
      order.store = null;
    }
  }
  if (current.length) {
    await Order.populate(current, {
      path: "store",
      select: "consumerId storeName ownerName phone address location image.url currentAgentId registeredBy",
      options: { lean: true },
    });
    const managerIds = [...new Set(current.map(({ store }) => store?.currentAgentId || store?.registeredBy).filter(Boolean))];
    const managers = managerIds.length
      ? await Agent.find({ agentId: { $in: managerIds }, ...partnerWorkScope(warehouseId) })
        .select("agentId +warehouseId").lean()
      : [];
    const workspaces = new Map(managers.map(agent => [agent.agentId, agent.warehouseId ?? null]));
    for (const order of current) {
      if (!order.store) continue;
      const { currentAgentId, registeredBy, consumerId, ...store } = order.store;
      const managerScope = workspaces.get(currentAgentId || registeredBy);
      const orderScope = order.warehouseId ?? null;
      order.store = null;
      if (consumerId !== order.consumerId || managerScope === undefined) continue;
      const photoUrl = typeof store.image?.url === "string"
        ? store.image.url.trim().replace(/^http:\/\/res\.cloudinary\.com\//i, "https://res.cloudinary.com/")
        : undefined;
      if (orderScope === warehouseId && managerScope === warehouseId) {
        if (photoUrl) store.image = { url: photoUrl };
        order.store = store;
      } else if (activeAssignment && (managerScope === orderScope || managerScope === warehouseId) && photoUrl) {
        // Released Delivery apps read only store.image.url. Never spread a
        // shared store's live details into this compatibility response.
        order.store = { image: { url: photoUrl } };
        order.storePhotoUrl = photoUrl;
      }
    }
  }
  for (const order of orders) {
    delete order.warehouseId;
  }
}

export function pickupStoreSnapshot(order) {
  if (!order?.deliveryAddress) return null;
  const { storeName, ownerName, phone, street, city, state, pincode } = order.deliveryAddress;
  return { storeName, ownerName, phone, address: [street, city, state, pincode].filter(Boolean).join(", ") };
}
