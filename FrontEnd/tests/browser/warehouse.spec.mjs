import { expect, test } from "@playwright/test";
import { employees, installFixtures } from "./admin-fixtures.mjs";

const path = "/api/warehouses";
const warehouse = (warehouseId, name) => ({ warehouseId, name, status: "ACTIVE", revision: 0,
  address: { street: "Test road", city: "Kolkata", state: "West Bengal", pincode: "700001" },
  contact: { name: "Contact", phone: "9123456789" }, location: { latitude: 22.5, longitude: 88.3 } });
const a = warehouse("WH-0000000000000001", "North warehouse"), b = warehouse("WH-0000000000000002", "South warehouse");

test("Admin switches warehouses without retaining the former order list", async ({ context, page }) => {
  const detail = value => route => route.fulfill({ json: { warehouse: value, admin: true, permissions: {}, permissionKeys: [] } });
  const orders = orderId => route => route.fulfill({ json: { orders: [{ orderId, storeName: "Synthetic store", status: "PLACED", totalAmount: 10, dueAmount: 10 }], pages: 1 } });
  await installFixtures(context, { overrides: {
    [path]: route => route.fulfill({ json: { admin: true, warehouses: [a, b] } }),
    [`${path}/${a.warehouseId}`]: detail(a), [`${path}/${b.warehouseId}`]: detail(b),
    [`${path}/${a.warehouseId}/orders`]: orders("NORTH-ORDER"), [`${path}/${b.warehouseId}/orders`]: orders("SOUTH-ORDER"),
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/warehouses");
  await page.getByRole("link", { name: /North warehouse/ }).click();
  await page.getByRole("navigation", { name: "Warehouse sections" }).getByRole("link", { name: "Orders", exact: true }).click();
  await expect(page.getByText(/NORTH-ORDER/)).toBeVisible();
  await page.getByRole("link", { name: "Back to warehouses" }).click();
  await page.getByRole("link", { name: /South warehouse/ }).click();
  await page.getByRole("navigation", { name: "Warehouse sections" }).getByRole("link", { name: "Orders", exact: true }).click();
  await expect(page.getByText(/SOUTH-ORDER/)).toBeVisible();
  await expect(page.getByText(/NORTH-ORDER/)).toHaveCount(0);
});

test("Warehouse-only Employee can open inventory without exposing orders or Main controls", async ({ context, page }) => {
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { hasWarehouses: true, employee: { ...employees[0], status: "ACTIVE", permissions: {} } } }),
    [`${path}/${a.warehouseId}`]: route => route.fulfill({ json: { warehouse: a, admin: false, permissions: { canViewWarehouseInventory: true } } }),
    [`${path}/${a.warehouseId}/inventory`]: route => route.fulfill({ json: { inventoryEnabled: true, total: 0, items: [] } }),
  } });
  await page.goto(`/employee/warehouses/${a.warehouseId}/inventory`);
  await expect(page.getByRole("heading", { name: "Warehouse inventory" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Warehouse sections" });
  await expect(tabs.getByRole("link", { name: "Inventory" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Orders" })).toHaveCount(0);
  await expect(tabs.getByRole("link", { name: "Staff" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review stock movement" })).toHaveCount(0);
  expect(network.requests.some(request => request.path.startsWith("/admin/"))).toBe(false);
});

test("Warehouse Bills exports all matching pages within the selected warehouse", async ({ context, page }) => {
  const billsPath = `${path}/${a.warehouseId}/bills`;
  let finishExport;
  const exportReady = new Promise(resolve => { finishExport = resolve; });
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { hasWarehouses: true, employee: { ...employees[0], status: "ACTIVE", permissions: {} } } }),
    [`${path}/${a.warehouseId}`]: route => route.fulfill({ json: { warehouse: a, admin: false, permissions: { canViewBills: true } } }),
    [billsPath]: route => route.fulfill({ json: { bills: [{ id: "invoice", invoiceNumber: "BS/123", orderId: "NORTH-ORDER", storeName: "North shop", status: "CONFIRMED" }], page: 1, pages: 2, total: 35 } }),
    [`${billsPath}/download`]: async route => {
      await exportReady;
      await route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4 synthetic combined",
        headers: { "Access-Control-Expose-Headers": "X-Invoices-Included", "X-Invoices-Included": "35" } });
    },
  } });
  await page.goto(`/employee/warehouses/${a.warehouseId}/bills`);
  const search = page.getByRole("searchbox", { name: "Search bills" });
  await search.fill("North");
  await expect(page.getByText("35 matching bills across all pages")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download all as Combined PDF" }).click();
  await expect(page.getByText("Preparing all matching invoices…")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download all as ZIP" })).toBeDisabled();
  await expect(search).toBeDisabled();
  finishExport();
  expect((await download).suggestedFilename()).toBe("bengol-invoices.pdf");
  await expect(page.getByText("Combined PDF downloaded with 35 invoices.")).toBeVisible();
  const exports = network.requests.filter(request => request.path.endsWith("/bills/download"));
  expect(exports.map(request => request.path)).toEqual([`${billsPath}/download`]);
  expect(Object.fromEntries(new URLSearchParams(exports[0].query))).toEqual({ q: "North", format: "pdf" });
});

test("Warehouse Orders reuses scoped code actions and clears codes when changing warehouses", async ({ context, page }) => {
  const codePath = warehouseId => `${path}/${warehouseId}/delivery-codes`;
  const detail = value => route => route.fulfill({ json: { warehouse: value, admin: true, permissions: {} } });
  const list = orderId => route => route.fulfill({ json: { orders: [{ orderId, storeName: "Preview Store", consumerId: "PREVIEW", status: "ASSIGNED" }], total: 1, page: 1, pages: 1, pageSize: 25 } });
  const reveal = route => route.fulfill({ json: { codes: [{ orderId: "NORTH-ORDER", deliveryCode: "000123" }], count: 1 } });
  const network = await installFixtures(context, { overrides: {
    [path]: route => route.fulfill({ json: { admin: true, warehouses: [a, b] } }),
    [`${path}/${a.warehouseId}`]: detail(a), [`${path}/${b.warehouseId}`]: detail(b),
    [codePath(a.warehouseId)]: list("NORTH-ORDER"), [codePath(b.warehouseId)]: list("SOUTH-ORDER"),
    [`${codePath(a.warehouseId)}/reveal-all`]: reveal,
  } });
  await page.goto(`/admin/warehouses/${a.warehouseId}/orders?view=codes`);
  await expect(page.getByRole("row", { name: "Delivery code for NORTH-ORDER" })).toBeVisible();
  await page.getByRole("button", { name: "Reveal all", exact: true }).click();
  await page.getByRole("button", { name: "Reveal all codes", exact: true }).click();
  await expect(page.getByText("000123", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to warehouses" }).click();
  await page.getByRole("link", { name: /South warehouse/ }).click();
  await page.getByRole("navigation", { name: "Warehouse sections" }).getByRole("link", { name: "Orders", exact: true }).click();
  await page.getByRole("button", { name: "Delivery codes", exact: true }).click();
  await expect(page.getByRole("row", { name: "Delivery code for SOUTH-ORDER" })).toBeVisible();
  await expect(page.getByText("000123", { exact: true })).toHaveCount(0);
  expect(network.requests.filter(item => item.path.endsWith("/reveal-all")).map(item => item.path)).toEqual([`${codePath(a.warehouseId)}/reveal-all`]);
  expect(network.requests.some(item => item.path.startsWith("/admin/delivery-codes"))).toBe(false);
});

test("warehouse-only report permission exposes Product Sales within the selected warehouse", async ({ context, page }) => {
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { hasWarehouses: true, employee: { ...employees[0], status: "ACTIVE", permissions: {} } } }),
    [`${path}/${a.warehouseId}`]: route => route.fulfill({ json: { warehouse: a, admin: false, permissions: { canViewWarehouseReports: true } } }),
    [`${path}/${a.warehouseId}/product-sales`]: route => route.fulfill({ json: {
      from: "2026-11-01", to: "2026-11-02", groupBy: "day", data: {
        totals: { orderValue: 120, collected: 10, outstanding: 110, orders: 1, quantity: 12, quantitiesByUnit: [
          { uom: "packet", soldQuantity: 12, deliveredQuantity: 11, returnedQuantity: 2, netDeliveredQuantity: 9 },
        ] }, trend: [], products: [], agents: [],
      },
    } }),
  } });
  await page.goto(`/employee/warehouses/${a.warehouseId}/product-sales`);
  await expect(page.getByRole("navigation", { name: "Warehouse sections" }).getByRole("link", { name: "Product Sales" })).toBeVisible();
  await expect(page.getByText("11 packets", { exact: true })).toBeVisible();
  expect(network.requests.some(request => request.path === `${path}/${a.warehouseId}/product-sales`)).toBe(true);
  expect(network.requests.some(request => request.path.startsWith("/admin/analytics") || request.path.startsWith("/targets/admin/"))).toBe(false);
});

test("Team Leader navigation stays inside the team and hides cash without permission", async ({ context, page }) => {
  const team = { warehouseId: "TM-0000000000000001", name: "East team", status: "ACTIVE", revision: 0 };
  const prefix = "/api/warehouses/" + team.warehouseId;
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], status: "ACTIVE", permissions: {} } } }),
    "/api/warehouses/teams": route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: { canVerifyPayments: false, canAssignDelivery: true } } }),
    [prefix + "/orders"]: route => route.fulfill({ json: { orders: [{ orderId: "EAST-ORDER", storeName: "Synthetic team store", status: "CONFIRMED", totalAmount: 10, dueAmount: 10 }], pages: 1 } }),
    [prefix + "/delivery-partners"]: route => route.fulfill({ json: { partners: [{ _id: "east-driver", name: "East delivery partner" }] } }),
    [prefix + "/orders/EAST-ORDER/assign"]: async route => {
      expect(route.request().postDataJSON()).toEqual({ partnerId: "east-driver" });
      await route.fulfill({ json: { success: true } });
    },
    [prefix + "/rates"]: route => route.fulfill({ json: { agents: [], products: [], rates: [], total: 0 } }),
    [prefix + "/order-history"]: route => route.fulfill({ json: { orders: [{ orderId: "EARLIER-ORDER", storeName: "Existing store", status: "SHIPPED", totalAmount: 15, dueAmount: 15 }], pages: 1 } }),
    [prefix + "/leaderboard"]: route => route.fulfill({ json: { agents: [{ agentId: "EAST-A", name: "East agent", sales: 125, rank: 1 }], partners: [{ id: "east-driver", name: "East driver", delivered: 1, rank: 1 }] } }),
  } });
  await page.goto("/employee/teams/" + team.warehouseId + "/orders");
  const navigation = page.getByRole("navigation", { name: "Team sections" });
  await expect(page.getByText(/EAST-ORDER/)).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Cash Verification" })).toHaveCount(0);
  await expect(navigation.getByRole("link", { name: "Members" })).toHaveCount(0);
  await page.getByRole("button", { name: "Assign delivery" }).click();
  await page.getByRole("combobox", { name: "Delivery partner", exact: true }).selectOption("east-driver");
  const assigned = page.waitForResponse(response => response.url().endsWith("/orders/EAST-ORDER/assign") && response.status() === 200);
  await page.getByRole("button", { name: "Confirm assignment" }).click();
  await assigned;
  await navigation.getByRole("link", { name: "Rates" }).click();
  await expect(page).toHaveURL("/employee/teams/" + team.warehouseId + "/rates");
  await expect(page.getByLabel("Rates for")).toBeVisible();
  await navigation.getByRole("link", { name: "Earlier orders" }).click();
  await expect(page.getByRole("heading", { name: /EARLIER-ORDER/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await navigation.getByRole("link", { name: "Leaderboard" }).click();
  await expect(page.getByRole("cell", { name: "East agent" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "East driver" })).toBeVisible();
  await page.getByRole("link", { name: "All teams" }).click();
  await expect(page.getByRole("link", { name: "East team" })).toBeVisible();
});

test("Team Leaders create, edit and confirm deletion of a team sales target", async ({ context, page }) => {
  const team = { warehouseId: "TM-0000000000000002", name: "Target team", status: "ACTIVE" };
  const prefix = `/api/warehouses/${team.warehouseId}`;
  let targets = [];
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], status: "ACTIVE", permissions: {} } } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: {} } }),
    [prefix + "/targets"]: async (route, entry) => {
      if (entry.method === "POST") {
        const body = JSON.parse(entry.body);
        expect(body).toMatchObject({ type: "SALES", targetValue: 100.5, period: "DAILY" });
        targets = [{ ...body, _id: "target-one", assignedAgentIds: ["EAST-A"], editable: true, completedAgents: 0, teamRevision: 0 }];
      }
      await route.fulfill({ json: { success: true, agents: [{ agentId: "EAST-A", name: "Agent A" }], targets } });
    },
    [prefix + "/targets/target-one"]: async (route, entry) => {
      const body = JSON.parse(entry.body);
      if (entry.method === "PATCH") {
        expect(body).toMatchObject({ name: "Revised target", targetValue: 100.5, expectedRevision: 0 });
        targets = [{ ...targets[0], ...body, teamRevision: 1 }];
      } else {
        expect(entry.method).toBe("DELETE");
        expect(body.expectedRevision).toBe(1);
        targets = [];
      }
      await route.fulfill({ json: { success: true } });
    },
  } });
  await page.goto(`/employee/teams/${team.warehouseId}/targets`);
  await page.getByLabel("Target name", { exact: true }).fill("Original target");
  await page.getByRole("combobox", { name: "Metric", exact: true }).selectOption("SALES");
  await page.getByLabel("Goal (₹ per agent)", { exact: true }).fill("100.50");
  await page.getByRole("button", { name: "Create target", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Original target" })).toBeVisible();
  await page.getByRole("button", { name: "Edit target", exact: true }).click();
  await page.locator("article").getByLabel("Target name", { exact: true }).fill("Revised target");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Revised target" })).toBeVisible();
  await page.getByRole("button", { name: "Delete target", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete team target?" }).getByRole("button", { name: "Delete target", exact: true }).click();
  await expect(page.getByText("No team targets yet.")).toBeVisible();
});
