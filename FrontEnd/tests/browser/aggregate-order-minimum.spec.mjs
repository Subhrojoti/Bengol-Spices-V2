import { expect, test } from "@playwright/test";
import { employees, installFixtures } from "./admin-fixtures.mjs";

const path = "/admin/order-minimum";
const empty = { RETAILER: 0, WHOLESALER: 0, DISTRIBUTOR: 0, HORECA: 0 };

for (const role of ["ADMIN", "EMPLOYEE"]) test(`${role} can configure common and store-specific minimums`, async ({ context, page }) => {
  let settings = { enabled: false, mode: "COMMON", common: 0, byStoreType: empty, revision: 0 };
  const updates = [];
  const network = await installFixtures(context, { role, overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions: { canManageOrderMinimum: true } } } }),
    [path]: (route, request) => {
      if (request.method === "PUT") {
        const { expectedRevision, ...input } = JSON.parse(request.body);
        expect(expectedRevision).toBe(settings.revision);
        updates.push(input);
        settings = { ...input, revision: settings.revision + 1 };
      }
      return route.fulfill({ json: { success: true, settings } });
    },
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${role.toLowerCase()}/order-minimum`);
  const enabled = page.getByRole("checkbox", { name: "Enable the aggregate minimum" });
  await expect(enabled).not.toBeChecked();
  await enabled.check();
  await page.getByLabel("Minimum packets per order").fill("30");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect.poll(() => updates.length).toBe(1);
  expect(updates[0]).toEqual({ enabled: true, mode: "COMMON", common: 30, byStoreType: empty });

  await page.getByLabel("Configuration mode").selectOption("STORE_TYPE");
  await page.getByLabel("Retailer minimum packets").fill("5");
  await page.getByLabel("Distributor minimum packets").fill("60");
  await page.getByLabel("HoReCa minimum packets").fill("12.5");
  await page.getByRole("button", { name: "Save settings" }).click();
  expect(updates).toHaveLength(1);
  await page.getByLabel("HoReCa minimum packets").fill("12");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect.poll(() => updates.length).toBe(2);
  expect(updates[1].byStoreType).toEqual({ RETAILER: 5, WHOLESALER: 0, DISTRIBUTOR: 60, HORECA: 12 });
  await enabled.uncheck();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect.poll(() => updates.length).toBe(3);
  expect(updates[2].enabled).toBe(false);
  expect(network.unknown).toEqual([]);
});

test("employees without the settings permission cannot load the page or API data", async ({ context, page }) => {
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions: { canManageProducts: true } } } }),
  } });
  await page.goto("/employee/order-minimum");
  await expect(page.getByText("Access Restricted", { exact: true })).toBeVisible();
  expect(network.requests.some(request => request.path === path)).toBe(false);
});
