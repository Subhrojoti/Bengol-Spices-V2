import Agent from "../models/Agent.js";
import Order from "../models/Order.js";
import { warehouseFilter } from "./warehouseAccess.service.js";
import { partnerWorkScope } from "./teamScope.service.js";

export const partnerCollectionFilter = (partnerId, warehouseId) => ({
  "delivery.partnerId": partnerId,
  $or: [{ status: "DELIVERED" }, {
    status: { $in: ["ASSIGNED", "SHIPPED", "OUT_FOR_DELIVERY"] }, ...partnerWorkScope(warehouseId),
  }],
});

// Live contacts and photos are available only within the current warehouse.
// Completed orders in a former warehouse still carry the saved address.
export async function populatePartnerStores(orders, warehouseId) {
  const current = orders.filter(order => (order.warehouseId ?? null) === warehouseId);
  if (current.length) {
    await Order.populate(current, {
      path: "store",
      select: "storeName ownerName phone address location image.url currentAgentId registeredBy",
      options: { lean: true },
    });
    const managerIds = [...new Set(current.map(({ store }) => store?.currentAgentId || store?.registeredBy).filter(Boolean))];
    const managers = new Set(managerIds.length
      ? await Agent.distinct("agentId", { agentId: { $in: managerIds }, ...warehouseFilter(warehouseId) })
      : []);
    for (const order of current) {
      if (!order.store) continue;
      const { currentAgentId, registeredBy, ...store } = order.store;
      order.store = managers.has(currentAgentId || registeredBy) ? store : null;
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
