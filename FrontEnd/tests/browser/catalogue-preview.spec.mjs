import { expect, test } from "@playwright/test";
import { employees, installFixtures } from "./admin-fixtures.mjs";

const path = "/products/catalogue-preview";
const quote = (sellingPrice, minOrderQty, availability = "AVAILABLE") => ({ sellingPrice, minOrderQty, availability });
const jeera = { _id: "j", name: "Jeera Powder", title: "100 g", sku: "JR-100", category: "Whole Spices",
  uom: "chain", packetsPerChain: 12, pricingUnit: "packet", imageUrl: "https://example.invalid/jeera.png",
  storeTypes: { RETAILER: quote(51, 2), WHOLESALER: quote(48, 4, "BELOW_MINIMUM"), DISTRIBUTOR: quote(42, 2), HORECA: quote(60, 3, "BLOCKED") } };
const almonds = { _id: "a", name: "Almonds", title: "250 g", sku: "ALM", category: "Dry Fruits",
  uom: "packet", storeTypes: { RETAILER: { ...quote(90, 3), agentDisplayPrice: 0 }, WHOLESALER: quote(80, 4),
    DISTRIBUTOR: quote(75, 5), HORECA: quote(85, 3) } };
const respond = route => route.fulfill({ json: { success: true, products: [jeera, almonds] } });

test("Admin can browse, combine filters and retry a read-only preview on a narrow display", async ({ context, page }) => {
  let fail = true;
  const network = await installFixtures(context, { overrides: {
    [path]: route => fail ? route.fulfill({ status: 503, json: { success: false } }) : respond(route),
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/catalogue-preview");
  await expect(page.getByRole("alert")).toContainText("Could not load the catalogue preview");
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  const card = page.getByRole("article").filter({ hasText: jeera.name });
  await expect(card).toContainText("₹51 / chain");
  await expect(card).toContainText("₹4.25 / packet");
  await expect(card).toContainText("12 packets per chain");
  await expect(card).toContainText("2 chains");
  for (const [label, price] of [["Retailer", 51], ["Wholesaler", 48], ["Distributor", 42], ["HoReCa", 60]]) {
    const type = card.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });
    await expect(type).toContainText(`₹${price} / chain`);
  }
  await expect(card).toContainText("Blocked for this type");
  await expect(card).toContainText("Stock below minimum");
  await expect(card.locator("img")).toHaveAttribute("src", jeera.imageUrl);
  const legacy = page.getByRole("article").filter({ hasText: almonds.name });
  await expect(legacy).toContainText("₹90 / packet");
  await expect(legacy).toContainText("Agent catalogue shows ₹0 / packet");
  const category = page.getByLabel("Product category"), search = page.getByLabel("Search products");
  await category.selectOption({ label: "Dry Fruits" });
  await search.fill("jr-100");
  await expect(page.getByText(/No matching products/)).toBeVisible();
  await category.selectOption({ label: "Whole Spices" });
  await expect(card).toBeVisible();
  await search.fill("100 g");
  await expect(card).toBeVisible();
  await expect(page.getByLabel("Store type", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Location-specific prices may differ/)).toBeVisible();
  expect(await page.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(network.requests.filter(r => r.method !== "GET")).toEqual([]);
  expect(network.requests.filter(r => r.path === path).map(r => r.query)).toEqual(["", ""]);
  expect(network.unknown).toEqual([]);
});

test("refresh clears previous prices during loading and handles an empty catalogue", async ({ context, page }) => {
  let refresh = false, finishRefresh;
  const waitForResult = new Promise(resolve => { finishRefresh = resolve; });
  await installFixtures(context, { overrides: { [path]: async route => {
    if (refresh) {
      await waitForResult;
      return route.fulfill({ json: { success: true, products: [] } });
    }
    return respond(route);
  } } });
  await page.goto("/admin/catalogue-preview");
  await expect(page.getByText("Jeera Powder", { exact: true })).toBeVisible();
  refresh = true;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  try {
    await expect(page.getByText("Loading catalogue…")).toBeVisible();
    await expect(page.getByRole("article")).toHaveCount(0);
  } finally { finishRefresh(); }
  await expect(page.getByText("No products are available to order.")).toBeVisible();
});

for (const allowed of [false, true]) test(`Employee catalogue permission is independent of product management: ${allowed}`, async ({ context, page }) => {
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE",
      permissions: { canViewCatalogue: allowed, canManageProducts: !allowed } } } }),
    [path]: respond,
  } });
  await page.goto("/employee/catalogue-preview");
  if (allowed) {
    await expect(page.getByRole("article").filter({ hasText: jeera.name })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit product" })).toHaveCount(0);
  } else {
    await expect(page.getByText("Access Restricted", { exact: true })).toBeVisible();
    expect(network.requests.some(r => r.path === path)).toBe(false);
  }
  expect(network.unknown).toEqual([]);
});
