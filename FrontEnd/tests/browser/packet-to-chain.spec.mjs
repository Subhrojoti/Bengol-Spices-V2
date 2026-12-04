import { expect, test } from "@playwright/test";
import { employees, installFixtures, products } from "./admin-fixtures.mjs";

for (const role of ["ADMIN", "EMPLOYEE"]) test(`${role} sees the exact conversion and must confirm before saving`, async ({ context, page }) => {
  let product = { ...products[0], uom: "packet", stock: 1000, price: 4.25 };
  const api = `/products/${product._id}/packet-to-chain`;
  const network = await installFixtures(context, { role, overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions: { canManageProducts: true } } } }),
    [`/products/single/${product._id}`]: route => route.fulfill({ json: { success: true, product } }),
    [`${api}/preview`]: (route, request) => {
      const { packetsPerChain, pricingUnit } = JSON.parse(request.body);
      if (packetsPerChain === 12) return route.fulfill({ status: 400, json: { message: "Choose a size that divides the stock exactly." } });
      expect(packetsPerChain).toBe(10);
      expect(pricingUnit).toBe("chain");
      return route.fulfill({ json: { success: true, reviewToken: "a".repeat(64), preview: {
        packetsPerChain: 10,
        before: { stock: 1000, prices: { price: 4.25 }, minimums: { minOrderQty: 12 } },
        after: { stock: 100, prices: { price: 42.5 }, minimums: { minOrderQty: 2 } },
        locationPrices: [{ id: "example", agentId: "AGENT-TEST", state: "WEST BENGAL", before: { retailerPrice: 4 }, after: { retailerPrice: 40 } }],
      } } });
    },
    [api]: (route, request) => {
      expect(JSON.parse(request.body)).toEqual({ packetsPerChain: 10, pricingUnit: "chain", confirmed: true, reviewToken: "a".repeat(64) });
      product = { ...product, uom: "chain", stock: 100, price: 42.5, packetsPerChain: 10, pricingUnit: "chain" };
      return route.fulfill({ json: { success: true } });
    },
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${role.toLowerCase()}/allproducts/${product._id}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Unit of measure" }).selectOption("chain");
  const preview = dialog.getByRole("button", { name: "Preview conversion" });
  const convert = dialog.getByRole("button", { name: "Convert to Chain" });
  await expect(preview).toBeDisabled();
  await dialog.getByLabel("Packets per chain").fill("12");
  await preview.click();
  await expect(dialog.getByRole("alert")).toContainText("divides the stock exactly");
  await dialog.getByLabel("Packets per chain").fill("10");
  await dialog.getByLabel("Show prices per").selectOption("chain");
  await preview.click();
  await expect(dialog.getByText("1,000 packets → 100 chains of 10 packets")).toBeVisible();
  await expect(dialog.getByText("12 packets → 2 chains (20 packets)")).toBeVisible();
  await expect(dialog.getByText("₹4.25 / packet → ₹42.50 / chain")).toBeVisible();
  await expect(dialog.getByText("₹4.00 / packet → ₹40.00 / chain")).toBeVisible();
  await expect(convert).toBeDisabled();
  await dialog.getByRole("checkbox", { name: "I reviewed the chain stock, prices and minimum quantities." }).check();
  await convert.click();
  await expect(dialog).toHaveCount(0);
  expect(network.requests.filter(request => request.path === api)).toHaveLength(1);
  expect(network.unknown).toEqual([]);
});
