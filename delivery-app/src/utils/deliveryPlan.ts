import type { AssignedOrder } from "@/types/api";

export function assignedAgents(orders: AssignedOrder[]) {
  const agents = new Map<string, string>();
  for (const order of orders) {
    if (order.agentId) agents.set(order.agentId, order.agentName || order.agentId);
  }
  return [...agents].map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function deliveryLoad(orders: AssignedOrder[]) {
  const variants = new Map<string, {
    key: string; name: string; sku?: string; uom: string; quantity: number; packetsPerChain?: number;
  }>();
  for (const order of orders) {
    for (const item of order.products) {
      const quantity = item.remainingDeliveryQuantity ?? item.quantity;
      if (quantity <= 0) continue;
      const variant = item.productId ? ["product", item.productId] : item.sku ? ["sku", item.sku] : ["name", item.name];
      const key = JSON.stringify([...variant, item.uom, item.packetsPerChain]);
      const existing = variants.get(key);
      if (existing) existing.quantity += quantity;
      else variants.set(key, { key, name: item.name, sku: item.sku, quantity, uom: item.uom, packetsPerChain: item.packetsPerChain });
    }
  }
  return [...variants.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.sku || "").localeCompare(b.sku || ""));
}
