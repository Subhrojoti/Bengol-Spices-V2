import { expect, test } from "@playwright/test";
import { installFixtures } from "./admin-fixtures.mjs";

test("Admin adds batch stock and records raw material usage from Manufacturing", async ({ context, page }) => {
  const base = "/products/manufacturing";
  const product = { _id: "sku-1", name: "Cumin powder", sku: "CUM-100", uom: "packet", stock: 0, recentDemand: 20, coverageDays: 0 };
  const material = { _id: "material-1", name: "Cumin seeds", unit: "kg", balanceMilli: 2000, reorderMilli: 1000, updatedAt: "2026-12-20T00:00:00Z" };
  let entries = [];
  const json = (route, data) => route.fulfill({ json: data });
  await installFixtures(context, { overrides: {
    [`${base}/dashboard`]: route => json(route, { products: [product], priority: [product] }),
    [`${base}/production`]: route => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        expect(body).toMatchObject({ productId: product._id, quantity: "4", unit: "packet", batchNumber: "CP001", mrp: "30.50" });
        expect(body.requestId).toHaveLength(36);
        entries = [{ ...product, _id: "batch-1", createdAt: "2026-12-18T00:00:00Z", unit: "packet",
          balance: 4, quantity: 4, batchNumber: body.batchNumber, mrpPaise: 3050 }];
        product.stock = 4;
        return json(route, { id: "batch-1" });
      }
      const period = new URL(route.request().url()).searchParams.get("period");
      const rows = period === "previous-month" ? [] : entries;
      return json(route, { entries: rows, total: rows.length, pageSize: 25, totals: rows.length ? [{ _id: "packet", quantity: 4 }] : [] });
    },
    [`${base}/materials`]: route => json(route, { materials: [material] }),
    [`${base}/materials/material-1`]: route => {
      expect(route.request().method()).toBe("PATCH");
      expect(route.request().postDataJSON()).toMatchObject({ name: "Jeera", unit: "g", reorderLevel: "1000", expectedUpdatedAt: material.updatedAt });
      Object.assign(material, { name: "Jeera", unit: "g", balanceMilli: 750000, reorderMilli: 1000000, detailsVersion: 1 });
      return json(route, { success: true });
    },
    [`${base}/materials/history`]: route => json(route, { entries: [], total: 0, pageSize: 25 }),
    [`${base}/materials/material-1/movements`]: route => {
      expect(route.request().postDataJSON()).toMatchObject({ kind: "USAGE", quantity: "1.25" });
      material.balanceMilli = 750;
      return json(route, { id: "usage-1" });
    },
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/manufacturing");
  await expect(page.getByRole("heading", { name: "What to produce first" })).toBeVisible();
  await page.getByLabel("Product / SKU").selectOption(product._id);
  await page.getByLabel("Quantity (packet)", { exact: true }).fill("4");
  await page.getByLabel("Batch number").fill("CP001");
  await page.getByLabel("Batch MRP (₹)").fill("30.50");
  await page.getByRole("button", { name: "Add batch to stock" }).click();
  await expect(page.getByRole("cell", { name: "CP001" })).toBeVisible();
  await page.getByLabel("Period").selectOption("previous-month");
  await expect(page.getByText("No entries in this period.")).toBeVisible();
  await page.getByRole("button", { name: "Raw materials", exact: true }).click();
  await page.getByRole("combobox", { name: "Raw material", exact: true }).selectOption(material._id);
  await page.getByRole("combobox", { name: "Movement", exact: true }).selectOption("USAGE");
  await page.getByLabel("Quantity (kg)").fill("1.25");
  await page.getByRole("button", { name: "Deduct usage" }).click();
  await expect(page.getByText("1 material needs attention")).toBeVisible();
  await expect(page.getByRole("cell", { name: "0.75 kg" })).toBeVisible();
  await page.getByRole("button", { name: "Edit material" }).click();
  await page.getByLabel("Material name").fill("Jeera");
  await page.getByLabel("Stock unit").selectOption("pieces");
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await page.getByLabel("Stock unit").selectOption("g");
  await expect(page.getByLabel("Low-stock threshold (g)")).toHaveValue("1000");
  await expect(page.getByText(/Available stock after saving: 750 g/)).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("cell", { name: "750 g" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Jeera" })).toBeVisible();
});

test("Manufacturing has independent employee access and blocks direct access without a grant", async ({ context, page }) => {
  let permissions = { canManageProducts: true };
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { name: "Operator", status: "ACTIVE", permissions } } }),
    "/products/manufacturing/dashboard": route => route.fulfill({ json: { products: [], priority: [] } }),
    "/products/manufacturing/production": route => route.fulfill({ json: { entries: [], totals: [], total: 0, pageSize: 25 } }),
  } });
  await page.goto("/employee/manufacturing");
  await expect(page.getByText("Access Restricted", { exact: true })).toBeVisible();
  expect(network.requests.some(row => row.path.startsWith("/products/manufacturing"))).toBe(false);
  permissions = { canManageManufacturing: true };
  await page.reload();
  await expect(page.getByRole("heading", { name: "What to produce first" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Manufacturing", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Team details" })).toHaveCount(0);
});
