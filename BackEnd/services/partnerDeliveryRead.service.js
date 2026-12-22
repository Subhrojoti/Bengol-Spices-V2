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
  const current = orders.filter(order => (order.warehouseId ?? null) === warehouseId ||
    (activeAssignment && canContinuePartnerWork(warehouseId, order.warehouseId)));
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
      if (orderScope === warehouseId && managerScope === warehouseId) {
        order.store = store;
      } else if (activeAssignment && (managerScope === orderScope || managerScope === warehouseId) && store.image?.url) {
        order.storePhotoUrl = store.image.url;
      }
    }
  }
  for (const order of orders) {
    if ((order.warehouseId ?? null) !== warehouseId) order.store = null;
    delete order.warehouseId;
  }
}

export function pickupStoreSnapshot(order) {
  if (!order?.deliveryAddress) return null;
  const { storeName, ownerName, phone, street, city, state, pincode } = order.deliveryAddress;
  return { storeName, ownerName, phone, address: [street, city, state, pincode].filter(Boolean).join(", ") };
}
