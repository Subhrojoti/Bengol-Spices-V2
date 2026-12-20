import test from "node:test";
import assert from "node:assert/strict";
import { deliveryAreaOptions, filterDeliveryAreas } from "../src/utils/deliveryAreas.ts";

const order = (orderId, street, city, pincode, liveAddress) => ({
  orderId, deliveryAddress: { street, city, pincode },
  store: liveAddress ? { address: liveAddress } : undefined,
});

test("delivery area choices group duplicate roads, distinguish cities, and prefer saved destinations", () => {
  const rows = [
    order("A", "Lake Road", "Kolkata", "700029", { street: "Office Road", pincode: "700001" }),
    order("B", " LAKE   ROAD ", "kolkata", "7000 29"),
    order("C", "Lake Road", "Howrah", "711101"),
    order("D", "", "", "—", { street: "Park Street", city: "Kolkata", pincode: "700016" }),
    order("E", "", "", ""),
  ];
  const { roads, pincodes } = deliveryAreaOptions(rows);
  assert.deepEqual(roads.map(item => item.label), ["Lake Road · Howrah", "Lake Road · Kolkata", "Park Street · Kolkata"]);
  assert.deepEqual(pincodes.map(item => item.label), ["700016", "700029", "711101"]);
  assert.deepEqual(filterDeliveryAreas(rows, [roads[1].value], []).map(row => row.orderId), ["A", "B"]);
});

test("delivery area filters match any choice within a group and both active groups", () => {
  const rows = [
    order("A", "Lake Road", "Kolkata", "700029"),
    order("B", "Lake Road", "Kolkata", "700031"),
    order("C", "Park Street", "Kolkata", "700016"),
    order("D", "Canal Road", "Kolkata", "700031"),
    order("E", "", "", ""),
  ];
  const { roads } = deliveryAreaOptions(rows);
  const selected = roads.filter(row => !row.label.startsWith("Canal")).map(row => row.value);
  const ids = (roadValues, pinValues) => filterDeliveryAreas(rows, roadValues, pinValues).map(row => row.orderId);
  assert.deepEqual(ids(selected, []), ["A", "B", "C"]);
  assert.deepEqual(ids([], ["700029", "700031"]), ["A", "B", "D"]);
  assert.deepEqual(ids(selected, ["700029", "700016"]), ["A", "C"]);
  assert.deepEqual(ids([roads[0].value], ["700029"]), []);
  assert.equal(filterDeliveryAreas(rows, [], []), rows);
});
