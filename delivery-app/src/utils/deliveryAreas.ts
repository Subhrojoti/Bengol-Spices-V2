import type { AssignedOrder } from "@/types/api";

const clean = (value: unknown) => typeof value === "string" ? value.normalize("NFKC").trim().replace(/\s+/g, " ") : "";

function roadFor(order: AssignedOrder) {
  const saved = order.deliveryAddress;
  const live = order.store?.address;
  const savedRoad = clean(saved?.street);
  const street = savedRoad || clean(live?.street);
  if (!street) return null;
  const address = savedRoad ? saved : live;
  const parts = [street, clean(address?.city), clean(address?.state)];
  return { value: JSON.stringify(parts.map(part => part.toLocaleLowerCase("en-IN"))), label: parts.filter(Boolean).join(" · ") };
}

function pincodeFor(order: AssignedOrder) {
  for (const value of [order.deliveryAddress?.pincode, order.store?.address?.pincode]) {
    const pin = (typeof value === "number" ? String(value) : clean(value)).replace(/\s/g, "");
    if (/^\d{6}$/.test(pin)) return pin;
  }
  return "";
}

export function deliveryAreaOptions(orders: AssignedOrder[]) {
  const roads = new Map<string, string>();
  const pincodes = new Set<string>();
  for (const order of orders) {
    const road = roadFor(order);
    if (road && !roads.has(road.value)) roads.set(road.value, road.label);
    const pin = pincodeFor(order);
    if (pin) pincodes.add(pin);
  }
  return {
    roads: [...roads].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, "en-IN")),
    pincodes: [...pincodes].sort().map(value => ({ value, label: value })),
  };
}

export function filterDeliveryAreas(orders: AssignedOrder[], roads: readonly string[], pincodes: readonly string[]) {
  if (!roads.length && !pincodes.length) return orders;
  const selectedRoads = new Set(roads), selectedPincodes = new Set(pincodes);
  return orders.filter(order => (!selectedRoads.size || selectedRoads.has(roadFor(order)?.value ?? ""))
    && (!selectedPincodes.size || selectedPincodes.has(pincodeFor(order))));
}
