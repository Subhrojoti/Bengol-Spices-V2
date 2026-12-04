import type { AssignedOrder } from "@/types/api";
import { distanceInMetres } from "./geo.js";
import type { DeliveryDestination, Point } from "./deliveryView";

export function nearestDeliveries(orders: AssignedOrder[], stops: DeliveryDestination[], origin: Point) {
  const distances = new Map(stops.map(stop => [stop.id, distanceInMetres(origin, stop) / 1000]));
  return orders.map(order => ({ order, distanceKm: distances.get(order.consumerId) ?? null }))
    .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || (a.order.consumerId || "").localeCompare(b.order.consumerId || ""));
}

export function suggestStops(stops: DeliveryDestination[], origin: Point): string[] {
  const remaining = [...stops];
  const sequence: string[] = [];
  let from = origin;
  while (remaining.length) {
    let index = 0;
    let closest = Infinity;
    for (const [candidate, stop] of remaining.entries()) {
      const distance = distanceInMetres(from, stop);
      if (distance < closest) { closest = distance; index = candidate; }
    }
    const [stop] = remaining.splice(index, 1);
    sequence.push(stop.id);
    from = stop;
  }
  return sequence;
}
