import { test, expect } from "@playwright/test";
import { installFixtures, products } from "./admin-fixtures.mjs";

test("product editing saves restrictions separately from prices and can unblock the last category", async ({ context, page }) => {
  let product = { ...products[0], blockedStoreTypes: [] };
  const writes = [];
  await installFixtures(context, { overrides: {
    [`/products/single/${product._id}`]: route => route.fulfill({ json: { success: true, product } }),
    [`/products/update/${product._id}`]: route => {
      const body = route.request().postData(); writes.push(body);
      const text = body.match(/name="blockedStoreTypes"\r?\n\r?\n([^\r\n]*)/)[1];
      product = { ...product, blockedStoreTypes: JSON.parse(text) };
      return route.fulfill({ json: { success: true } });
    },
  } });
  await page.goto(`/admin/allproducts/${product._id}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Block for HoReCa", { exact: true }).check();
  await page.getByRole('group', { name: 'Store-type availability', exact: true }).screenshot({ path: '../output/catalogue-admin-desktop.png' });
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Blocked for: HoReCa", { exact: true })).toBeVisible();
  expect(writes[0]).toContain('["HORECA"]');
  expect(writes[0]).not.toContain('name="stock"');
  expect(writes[0]).not.toContain('name="horecaPrice"');
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Block for HoReCa", { exact: true })).toBeChecked();
  await page.getByLabel("Block for HoReCa", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Available to all store types", { exact: true })).toBeVisible();
  expect(writes[1]).toContain('[]');
});

test("creation defaults to all categories and restriction controls fit narrow screens", async ({ context, page }) => {
  await installFixtures(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/products');
  const field = page.getByRole('group', { name: 'Store-type availability', exact: true });
  await expect(field).toBeVisible();
  await expect(field.locator('input:checked')).toHaveCount(0);
  await field.getByLabel('Block for HoReCa', { exact: true }).check();
  await field.getByLabel('Block for Distributor', { exact: true }).check();
  await expect(field.locator('input:checked')).toHaveCount(2);
  expect(await field.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await field.screenshot({ path: '../output/catalogue-admin-narrow.png' });
});
