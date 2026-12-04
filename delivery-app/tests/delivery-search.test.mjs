import test from "node:test";
import assert from "node:assert/strict";
import { buildDeliverySearch, searchDeliveries, orderSearchFields, pickupSearchFields } from "../src/utils/deliverySearch.ts";

const address = { storeName: "Ghosh & Sons", ownerName: "Minati Ghosh", phone: "+91 (98765) 43120", street: "74 Lake Road", city: "Kolkata", pincode: "700029" };
const a = { orderId: "ORD2026-0018", agentId: "A", status: "ASSIGNED", deliveryAddress: address };
const b = { orderId: "ORD2026-0019", agentId: "B", status: "SHIPPED", deliveryAddress: address };
const c = { orderId: "ORD2026-0020", agentId: "A", status: "SHIPPED", deliveryAddress: { storeName: "Other Outlet" } };

test("delivery search finds every matching order by store, owner, phone, address, pincode and order ID", () => {
  const rows = [b, c, a];
  const index = buildDeliverySearch(rows, orderSearchFields);
  for (const query of ["  gHoSh & so  ", "MIna ghos", "876543", "98765 43120", "+91 98765-43120", "Lake Kolkata", "70002"]) {
    assert.deepEqual(searchDeliveries(rows, index, query), [b, a], query);
  }
  assert.deepEqual(searchDeliveries(rows, index, "ord20260018"), [a]);
  assert.deepEqual(searchDeliveries(rows, index, "ORD2026-0019"), [b]);
  assert.deepEqual(searchDeliveries(rows, index, "no match"), []);
  assert.equal(searchDeliveries(rows, index, ""), rows);
});

test("search honors the provided status and agent subset and preserves its sorting", () => {
  const filtered = [b, c, a].filter(order => order.status === "SHIPPED" && order.agentId === "B");
  const index = buildDeliverySearch(filtered, orderSearchFields);
  assert.deepEqual(searchDeliveries(filtered, index, "ghosh"), [b]);
  assert.deepEqual(searchDeliveries(filtered, index, a.orderId), []);
});

test("completed and active returns search saved contact details and handle legacy rows without them", () => {
  const pickup = { orderId: a.orderId, returnId: "RET-100", storeDetails: { ...address, address: "74 Lake Road, Kolkata, 700029" } };
  const legacy = { orderId: c.orderId, returnId: "RET-200" };
  const rows = [pickup, legacy], index = buildDeliverySearch(rows, pickupSearchFields);
  for (const query of ["Minati", "lake 700029", "9876543120", a.orderId, "ret100"]) {
    assert.deepEqual(searchDeliveries(rows, index, query), [pickup], query);
  }
  assert.deepEqual(searchDeliveries(rows, index, "200"), [legacy]);
});
