const test = require("node:test");
const assert = require("node:assert/strict");
const { component } = require("./helpers/component.cjs");

const units = [
  { uom: "packet", packetsPerChain: null, soldQuantity: 100, deliveredQuantity: 80, returnedQuantity: 5, netDeliveredQuantity: 75 },
  { uom: "chain", packetsPerChain: 10, soldQuantity: 2, deliveredQuantity: 2, returnedQuantity: 0, netDeliveredQuantity: 2 },
];
const product = { productId: "demo", name: "Preview spice", quantity: 102, orderValue: 500, collected: 60, outstanding: 440, orders: 2, share: 100 };

function visibleText(node) {
  if (Array.isArray(node)) return node.map(visibleText).join(" ");
  if (typeof node === "string") return node;
  if (!node || typeof node !== "object") return "";
  if (typeof node.type === "function") return visibleText(node.type(node.props));
  return visibleText(node.props?.children);
}

function salesView(data) {
  const harness = component("../app/sales.tsx", {
    "@/hooks/useSalesTarget": { useProductSales: () => ({ data }) },
    "@/utils/uom": { formatQuantity: (value, unit) => `${value} ${unit}${["packet", "chain"].includes(unit) && value !== 1 ? "s" : ""}` },
  });
  harness.render();
  return harness.nodes().find(node => node.type === "FlatList");
}

test("Agent My Sales labels fulfillment figures without merging packets and chains", () => {
  const list = salesView({ totals: { ...product, quantitiesByUnit: units }, products: [{ ...product, quantitiesByUnit: units }] });
  const header = visibleText(list.props.ListHeaderComponent);
  const row = visibleText(list.props.renderItem({ item: list.props.data[0] }));
  for (const content of [header, row]) {
    assert.match(content, /Delivered quantity\s+80 packets \+ 2 chains \(10 packets\/chain\)/);
    assert.match(content, /Returned quantity\s+5 packets/);
    assert.match(content, /Net delivered\s+75 packets/);
  }
});

test("Agent My Sales keeps old reports readable before the quantity fields are available", () => {
  const list = salesView({ totals: product, products: [{ ...product, quantityByUnit: [{ quantity: 100, uom: "packet" }, { quantity: 2, uom: "chain" }] }] });
  const row = visibleText(list.props.renderItem({ item: list.props.data[0] }));
  assert.match(row, /100 packets \+ 2 chains ordered/);
  assert.doesNotMatch(row, /Delivered quantity/);
});
