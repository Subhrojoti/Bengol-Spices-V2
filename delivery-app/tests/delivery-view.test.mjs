import test from "node:test";
import assert from "node:assert/strict";
import { deliveryDestinations, activeStopIds, addStop, moveStop, collectionAmount, deliveryPoint } from "../src/utils/deliveryView.ts";
import { formatDate, formatDateTime, formatRelative } from "../src/utils/date.ts";
import { assignedAgents, deliveryLoad } from "../src/utils/deliveryPlan.ts";
import { nearestDeliveries, suggestStops } from "../src/utils/nearestDeliveries.ts";

const order = (orderId, consumerId, extra = {}) => ({ orderId, consumerId, status: "ASSIGNED", store: { storeName: consumerId, location: { latitude: 22.57, longitude: 88.36 } }, deliveryAddress: { street: "Demo street", city: "Kolkata" }, ...extra });
test("map destinations use active responsibility, valid coordinates and unique order IDs", () => {
  const first = order("ONE", "STORE-A"), second = order("TWO", "STORE-A");
  const rows = [first, second, first, order("THREE", "STORE-B"), order("FINISHED", "STORE-C", { status: "DELIVERED" }), order("CANCELLED", "STORE-D", { status: "CANCELLED" }), order("BAD", "STORE-E", { store: { location: { latitude: 999, longitude: 88 } } })];
  const points = deliveryDestinations(rows);
  assert.deepEqual(points.map(p => [p.id, p.orders]), [["STORE-A", ["ONE", "TWO"]], ["STORE-B", ["THREE"]]]);
  assert.deepEqual(deliveryPoint(order("FALLBACK", "STORE", { store: { location: { latitude: NaN, longitude: 88 } }, orderLocation: { latitude: 22, longitude: 88 } })), { latitude: 22, longitude: 88 });
});
test("manual stop plans reject duplicates/stale destinations and safely reorder known stops", () => {
  const points = deliveryDestinations([order("A", "A"), order("B", "B"), order("C", "C")]);
  const ids = activeStopIds(["A", "A", "OLD", "B"], points);
  assert.deepEqual(ids, ["A", "B"]); assert.deepEqual(addStop(ids, "A"), ["A", "B"]);
  assert.deepEqual(moveStop(ids, "B", -1), ["B", "A"]); assert.deepEqual(moveStop(ids, "MISSING", 1), ids); assert.deepEqual(moveStop(ids, "A", -1), ids);
  const remaining = points.filter(p => !ids.includes(p.id)); assert.deepEqual(remaining.map(p => p.id), ["C"]);
});
test("nearest deliveries share store distances and leave missing or zero GPS unranked", () => {
  const first = order("NEAR-1", "NEAR"), second = order("NEAR-2", "NEAR");
  const far = order("FAR", "FAR", { store: { location: { latitude: 22.67, longitude: 88.36 } } });
  const missing = order("MISSING", "MISSING", { store: { location: { latitude: 0, longitude: 0 } }, orderLocation: { latitude: 22.57, longitude: 88.36 } });
  const rows = [missing, far, first, second];
  const sorted = nearestDeliveries(rows, deliveryDestinations(rows, true), { latitude: 22.57, longitude: 88.36 });
  assert.deepEqual(sorted.map(row => row.order.orderId), ["NEAR-1", "NEAR-2", "FAR", "MISSING"]);
  assert.equal(sorted[0].distanceKm, 0);
  assert(Math.abs(sorted[2].distanceKm - 11.119) < 0.01);
  assert.equal(sorted[3].distanceKm, null);
  assert.equal(rows[0].orderId, "MISSING");
});
test("suggestion uses the closest next store and leaves the manual plan untouched", () => {
  const stops = [
    { id: "A", latitude: 22.5, longitude: 88.55 },
    { id: "B", latitude: 22.5, longitude: 88.63 },
    { id: "C", latitude: 22.5, longitude: 88.4 },
  ];
  assert.deepEqual(suggestStops(stops, { latitude: 22.5, longitude: 88.5 }), ["A", "B", "C"]);
  assert.deepEqual(suggestStops(stops, stops[2]), ["C", "A", "B"]);
  assert.deepEqual(stops.map(stop => stop.id), ["A", "B", "C"]);
});
test("collections require an explicit exact amount, respect dues and require UPI references", () => {
  for (const amount of ["", " ", "0", "-2", "1e2", "1.234", "201", "garbage", "Infinity"]) assert.equal(collectionAmount(amount, 200, "CASH", ""), null, amount);
  assert.equal(collectionAmount("25.50", 200, "CASH", ""), 25.5);
  assert.equal(collectionAmount("200", 200, "CASH", ""), 200);
  assert.equal(collectionAmount("0.50", 0.50, "CASH", ""), 0.5); assert.equal(collectionAmount("0.25", 0.50, "CASH", ""), null);
  assert.equal(collectionAmount("25", 200, "UPI", ""), null); assert.equal(collectionAmount("25", 200, "UPI", "REF123"), 25);
});
test("missing and malformed legacy dates do not crash history or notifications", () => {
  for (const date of [undefined, null, "", "not-a-date", new Date(NaN)]) for (const render of [formatDate, formatDateTime, formatRelative]) assert.equal(render(date), "Date not recorded");
  assert.match(formatDate("2026-11-01T12:00:00Z"), /2026/); assert.match(formatDateTime("2026-11-01T12:00:00Z"), /2026/);
});

test("delivery load combines the selected agents' variants, excludes returned items and retains Chain packet sizes", () => {
  const first = order("A", "S1", { agentId: "A1", agentName: "Uma", products: [
    { productId: "P1", sku: "L-12", name: "Spice", quantity: 5, remainingDeliveryQuantity: 3, uom: "chain", packetsPerChain: 12 },
    { productId: "P2", sku: "L-24", name: "Spice", quantity: 2, uom: "chain", packetsPerChain: 24 },
  ] });
  const second = order("B", "S2", { agentId: "A2", agentName: "Hari", products: [
    { ...first.products[0], remainingDeliveryQuantity: 1 },
    { ...first.products[1], remainingDeliveryQuantity: 0 },
  ] });
  assert.deepEqual(assignedAgents([first, second, first]).map(agent => agent.id), ["A2", "A1"]);
  assert.deepEqual(deliveryLoad([first, second]).map(item => [item.sku, item.quantity, item.packetsPerChain]), [["L-12", 4, 12], ["L-24", 2, 24]]);
  assert.deepEqual(deliveryLoad([second]).map(item => item.quantity), [1]);
});
