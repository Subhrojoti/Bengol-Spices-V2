const test = require("node:test");
const assert = require("node:assert/strict");
const { component } = require("./helpers/component.cjs");

test("an Agent must remove a blocked line before saving the remaining draft", async () => {
  const order = { paidAmount: 10, totalAmount: 55, revision: 3, products: [
    { productId: "jeera", quantity: 10 }, { productId: "pepper", quantity: 5 },
  ] };
  const data = {
    order, products: [{ productId: "pepper", name: "Pepper", uom: "packet", unitPrice: 5, minOrderQty: 1, availableStock: 10 }],
    restrictedProducts: [{ productId: "jeera", name: "Jeera Powder" }],
    requiredPackets: 6,
    pricingReview: { version: 7, storeType: "WHOLESALER" },
  };
  const writes = [];
  const screen = component("../app/orders/[orderId]/edit.tsx", {
    "expo-router": { useLocalSearchParams: () => ({ orderId: "test-draft" }), useRouter: () => ({ back() {} }) },
    "expo-secure-store": { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} },
    "@tanstack/react-query": { useQuery: () => ({ data }), useQueryClient: () => ({ invalidateQueries() {} }) },
    axios: { isAxiosError: () => false },
    "@/api/orderEditing.api": { orderEditingApi: { save: async (id, body) => writes.push({ id, ...body }) } },
    "@/hooks/useAgent": { useProfile: () => ({ data: { agentId: "agent" } }) },
    "@/hooks/useOrders": { useRefreshAfterOrderActivity: () => () => {} },
    "@/hooks/useProductSearch": { useProductSearch: () => ({ filtered: [], search: "dry fruits", category: "dry fruits" }) },
    "@/utils/aggregateOrderMinimum": require("../src/utils/aggregateOrderMinimum.ts"),
    "@/utils/requestId": { newRequestId: () => "test-edit-request" },
    "@/utils/pricing": { formatProductPrice: String },
    "@/utils/uom": require("../src/utils/uom.ts"),
    "@/utils/orderEdit": { initialEditQuantities: lines => Object.fromEntries(lines.map(line => [line.productId, String(line.quantity)])) },
    "@/utils/toast": { toast: { success() {} } },
  });
  const button = label => screen.nodes().find(node => node.props?.label === label);
  screen.render({});
  await screen.settle();
  screen.render({});
  assert.equal(button("Save order changes").props.disabled, true);
  await button("Save order changes").props.onPress();
  assert.equal(writes.length, 0);
  button("Remove Jeera Powder").props.onPress();
  screen.render({});
  assert.equal(button("Save order changes").props.disabled, true);
  data.requiredPackets = 5;
  screen.render({});
  assert.equal(button("Save order changes").props.disabled, true);
  screen.nodes().find(node => node.props?.accessibilityRole === "checkbox").props.onPress();
  screen.render({});
  assert.equal(button("Save order changes").props.disabled, false);
  // Pepper was outside the active search/category, but is still in the save payload.
  await button("Save order changes").props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(writes)), [{
    id: "test-draft", clientRequestId: "test-edit-request", expectedRevision: 3, expectedTotal: 25,
    reviewedStoreTypeVersion: 7,
    products: [{ productId: "pepper", quantity: 5 }],
  }]);
});
