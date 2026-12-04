import { test, expect } from "@playwright/test";
import { employees, installFixtures, products } from "./admin-fixtures.mjs";

const initial = ["Blended Spices", "Whole Spices", "Dry Fruits"];

test("Admin can add a category, categorize a legacy product and filter the product list", async ({ context, page }) => {
  let legacy = { ...products[0], category: undefined };
  const categories = [...initial];
  const network = await installFixtures(context, { overrides: {
    "/products/all": route => route.fulfill({ json: { success: true, products: [legacy, { ...products[1], category: "Dry Fruits" }] } }),
    "/products/categories": (route, request) => {
      if (request.method === "GET") return route.fulfill({ json: { success: true, categories } });
      const { name } = JSON.parse(request.body);
      categories.push(name);
      return route.fulfill({ status: 201, json: { success: true, category: name } });
    },
    [`/products/update/${legacy._id}`]: (route, request) => {
      expect(request.body).toContain('name="category"\r\n\r\nDried Herbs');
      expect(request.body).not.toContain('name="stock"');
      expect(request.body).not.toContain('name="price"');
      legacy = { ...legacy, category: "Dried Herbs" };
      return route.fulfill({ json: { success: true } });
    },
  } });
  await page.goto("/admin/allproducts");
  await expect(page.getByText("Uncategorized", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit product" }).first().click();
  await page.getByRole("button", { name: "+ Add category", exact: true }).click();
  await page.getByRole("textbox", { name: "New category name" }).fill("Dried Herbs");
  await page.getByRole("button", { name: "Add category", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Product category" })).toHaveValue("Dried Herbs");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page.getByRole("button", { name: "Dried Herbs", exact: true }).click();
  await expect(page.getByText(legacy.name, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(products[1].name, { exact: true })).toHaveCount(0);
  expect(network.unknown).toEqual([]);
});

test("A permitted employee can select a category while category creation is Admin-only", async ({ context, page }) => {
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { success: true, employee: { ...employees[0], status: "ACTIVE", permissions: { canManageProducts: true } } } }),
  } });
  await page.goto("/employee/products");
  const picker = page.getByRole("combobox", { name: "Product category" });
  await picker.selectOption("Whole Spices");
  await expect(picker).toHaveValue("Whole Spices");
  await expect(page.getByRole("button", { name: "+ Add category", exact: true })).toHaveCount(0);
});
