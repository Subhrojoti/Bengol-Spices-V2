import { expect, test } from "@playwright/test";
import { installFixtures } from "./admin-fixtures.mjs";

const stores = [
  { consumerId: "CLOSE", storeName: "Close shop", distanceKm: 1.234, missingGps: false, orderCount: 2,
    orders: [{ orderId: "CLOSE-1", status: "ASSIGNED" }, { orderId: "CLOSE-2", status: "ASSIGNED" }] },
  { consumerId: "MISSING", storeName: "Missing location shop", distanceKm: null, missingGps: true, orderCount: 1,
    orders: [{ orderId: "MISSING-1", status: "ASSIGNED" }] },
];
const response = { success: true, stores, page: 1, pages: 1, total: 2, missing: 1, pageSize: 25 };

test("Main Orders keeps the filters, groups nearby orders and restores the date list", async ({ context, page }) => {
  const path = "/admin/order-workspace/nearest";
  const network = await installFixtures(context, { overrides: { [path]: route => route.fulfill({ json: response }) } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/order-management?status=ASSIGNED&dateBasis=CONFIRMED");
  const sorting = page.getByRole("combobox", { name: "Sort orders" });
  await sorting.selectOption("nearest");
  await page.getByRole("button", { name: "Use this starting point" }).click();
  await expect(page.getByRole("alert")).toContainText("Enter a valid latitude");
  expect(network.requests.some(item => item.path === path)).toBe(false);
  await page.getByLabel("Reference latitude").fill("22.5");
  await page.getByLabel("Reference longitude").fill("88.3");
  await page.getByRole("button", { name: "Use this starting point" }).click();
  await expect(page.getByRole("heading", { name: "Close shop" })).toBeVisible();
  await expect(page.getByText("1.23 km")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Stores without usable GPS" })).toBeVisible();
  await expect(page.getByRole("button", { name: "CLOSE-2" })).toBeVisible();
  const query = new URLSearchParams(network.requests.find(item => item.path === path).query);
  expect([query.get("status"), query.get("dateBasis"), query.get("latitude"), query.get("longitude")]).toEqual(["ASSIGNED", "CONFIRMED", "22.5", "88.3"]);
  await sorting.selectOption("date");
  await expect(page.getByRole("heading", { name: "All orders" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Order status" })).toHaveValue("ASSIGNED");
});

test("Warehouse Orders uses the saved warehouse origin, without taking a Main Operations reference", async ({ context, page }) => {
  const id = "WH-0000000000000001", path = `/api/warehouses/${id}`;
  const network = await installFixtures(context, { overrides: {
    [path]: route => route.fulfill({ json: { admin: true, permissions: {}, warehouse: { warehouseId: id, name: "North warehouse", status: "ACTIVE" } } }),
    [`${path}/orders`]: route => route.fulfill({ json: { orders: [], pages: 1 } }),
    [`${path}/orders/nearest`]: route => route.fulfill({ json: response }),
  } });
  await page.goto(`/admin/warehouses/${id}/orders`);
  await page.getByRole("combobox", { name: "Sort orders" }).selectOption("nearest");
  await expect(page.getByText("Straight-line distances in kilometres from North warehouse.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Close shop" })).toBeVisible();
  await expect(page.getByLabel("Reference latitude")).toHaveCount(0);
  expect(network.requests.find(item => item.path === `${path}/orders/nearest`).query).not.toContain("latitude");
});
