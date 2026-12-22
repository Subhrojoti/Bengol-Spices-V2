import { expect, test } from "@playwright/test";
import { cash, employees, fixtureResponse, installFixtures } from "./admin-fixtures.mjs";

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
  const northInvoice = "123456789012345678901250";
  let finishExport;
  const exportReady = new Promise(resolve => { finishExport = resolve; });
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { hasWarehouses: true, employee: { ...employees[0], status: "ACTIVE", permissions: {} } } }),
    [`${path}/${a.warehouseId}`]: route => route.fulfill({ json: { warehouse: a, admin: false, permissions: { canViewBills: true } } }),
    [billsPath]: route => route.fulfill({ json: { bills: [{ id: northInvoice, invoiceNumber: "BS/123", orderId: "NORTH-ORDER", storeName: "North shop", status: "CONFIRMED" }], page: 1, pages: 2, total: 35 } }),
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
  const excludeDelivered = page.getByRole("checkbox", { name: "Exclude delivered orders" });
  await excludeDelivered.click();
  await expect(excludeDelivered).toBeChecked();
  await page.getByRole("checkbox", { name: "Select invoice BS/123" }).check();
  const selected = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download selected as Combined PDF" }).click();
  await selected;
  const [selectedRequest] = network.requests.filter(request => request.path === `${billsPath}/download` && request.method === "POST");
  expect(Object.fromEntries(new URLSearchParams(selectedRequest.query))).toEqual({ q: "North", format: "pdf", excludeDelivered: "true" });
  expect(JSON.parse(selectedRequest.body)).toEqual({ invoiceIds: [northInvoice] });
  await expect(page).toHaveURL(/excludeDelivered=true/);
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Exclude delivered orders" })).toBeChecked();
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
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: {
      canGetAllOrders: true, canAssignDelivery: true, canManageTeamRates: true, canViewTeamOrderHistory: true, canViewDashboardSummary: true,
    } } }),
    [prefix + "/orders"]: route => route.fulfill({ json: { orders: [{ orderId: "EAST-ORDER", storeName: "Synthetic team store", status: "CONFIRMED", totalAmount: 10, dueAmount: 10 }], pages: 1 } }),
    [prefix + "/dashboard"]: route => route.fulfill({ json: { staff: { agents: 1, deliveryPartners: 1, employees: 0 },
      stores: 1, orders: [], sales: { orderValue: 125, collected: 0, outstanding: 125, awaitingVerification: 0 }, returns: 0, lowStock: 0 } }),
    [prefix + "/dispatch-mappings"]: route => {
      if (route.request().method() === "PUT") {
        expect(route.request().postDataJSON()).toEqual({ agentId: "east-a", partnerId: "east-driver", enabled: true, expectedUpdatedAt: null });
        return route.fulfill({ json: { success: true } });
      }
      return route.fulfill({ json: { agents: [{ agentId: "east-a", name: "East agent" }], mappings: [],
        partners: [{ _id: "east-driver", name: "East driver", status: "ACTIVE" }] } });
    },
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
  const navigation = page.getByRole("navigation", { name: "Team navigation" });
  await expect(page.getByText(/EAST-ORDER/)).toBeVisible();
  await expect(navigation.getByRole("link", { name: "East team" })).toHaveAttribute("aria-current", "location");
  await expect(navigation.getByRole("link", { name: "Orders", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("main").getByRole("navigation", { name: "Team sections" })).toHaveCount(0);
  await expect(navigation.getByRole("link", { name: "Cash Verification" })).toHaveCount(0);
  await expect(navigation.getByRole("link", { name: "Members" })).toHaveCount(0);
  await page.getByRole("button", { name: "Assign delivery" }).click();
  await page.getByRole("combobox", { name: "Delivery partner", exact: true }).selectOption("east-driver");
  const assigned = page.waitForResponse(response => response.url().endsWith("/orders/EAST-ORDER/assign") && response.status() === 200);
  await page.getByRole("button", { name: "Confirm assignment" }).click();
  await assigned;
  await navigation.getByRole("link", { name: "Agent mapping" }).click();
  await page.getByRole("combobox", { name: "Sales agent" }).selectOption("east-a");
  await page.getByRole("combobox", { name: "Delivery partner" }).selectOption("east-driver");
  const mapped = page.waitForResponse(response => response.url().endsWith(prefix + "/dispatch-mappings") && response.request().method() === "PUT");
  await page.getByRole("button", { name: "Save mapping" }).click();
  expect((await mapped).status()).toBe(200);
  await navigation.getByRole("link", { name: "Rates" }).click();
  await expect(page).toHaveURL("/employee/teams/" + team.warehouseId + "/rates");
  await expect(page.getByLabel("Rates for")).toBeVisible();
  await navigation.getByRole("link", { name: "Earlier orders" }).click();
  await expect(page.getByRole("heading", { name: /EARLIER-ORDER/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await navigation.getByRole("link", { name: "Leaderboard" }).click();
  await expect(page.getByRole("cell", { name: "East agent" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "East driver" })).toBeVisible();
  await navigation.getByRole("link", { name: "East team" }).click();
  await expect(page).toHaveURL(`/employee/teams/${team.warehouseId}/dashboard`);
  await expect(navigation.getByRole("link", { name: "Dashboard", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Sales and collections" })).toBeVisible();
});

test("Team Catalogue opens from the dashboard, shows scoped pack rates and refreshes after a change", async ({ context, page }) => {
  const team = warehouse("TM-0000000000000077", "Catalogue team");
  const prefix = `${path}/${team.warehouseId}`;
  const teamPage = `/employee/teams/${team.warehouseId}`;
  const agent = { agentId: "CATALOGUE-A", name: "Assigned Agent" };
  let price = 60, permitted = true, writes = 0;
  const priceCard = (packSize, sku, current, availability, rateSource = "TEAM") => ({ _id: sku, name: "Turmeric", packSize, category: "Blended Spices", sku,
    uom: "chain", pricingUnit: "packet", packetsPerChain: 4, stock: availability === "OUT_OF_STOCK" ? 0 : 12,
    storeTypes: Object.fromEntries(["RETAILER", "WHOLESALER", "DISTRIBUTOR", "HORECA"].map(type => [type, {
      sellingPrice: current, rateSource, minOrderQty: 1, availability: type === "HORECA" && availability === "AVAILABLE" ? "BLOCKED" : availability,
    }])) });
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], permissions: {} } } }),
    [`${path}/teams`]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: { canViewDashboardSummary: true, canManageTeamRates: true } } }),
    [`${prefix}/team-filter-options`]: route => route.fulfill({ json: { agents: [agent], partners: [] } }),
    [`${prefix}/dashboard`]: route => route.fulfill({ json: { staff: { agents: 1, deliveryPartners: 0 }, stores: 1,
      orders: [], sales: { orderValue: 0, collected: 0, outstanding: 0, awaitingVerification: 0 }, returns: 0, lowStock: 0 } }),
    [`${prefix}/catalogue`]: (route, entry) => {
      if (!permitted) return route.fulfill({ status: 403, json: { success: false } });
      const query = new URLSearchParams(entry.query);
      const scoped = query.get("agentId") === agent.agentId;
      const products = [priceCard("250 g", "TUR-250", scoped ? 52 : price, "AVAILABLE", scoped ? "AGENT" : "TEAM"),
        priceCard("500 g", "TUR-500", 108, "OUT_OF_STOCK", "DEFAULT")].filter(product => `${product.name} ${product.sku}`.includes(query.get("q") || ""));
      const page = Number(query.get("page")) || 1;
      return route.fulfill({ json: { products: products.slice(page - 1, page), agents: [agent], page, pageSize: 1, pages: Math.max(1, products.length), total: products.length } });
    },
    [`${prefix}/rates`]: route => route.fulfill({ json: { agents: [agent], total: 1,
      categories: ["Whole Spices"], products: [{ ...priceCard("250 g", "TUR-250", price, "AVAILABLE"), category: "Whole Spices", rateVersion: "version1", defaultRates: { retailerPrice: 70 } }], rates: [{ agentId: "", product: "TUR-250", prices: { retailerPrice: price } }] } }),
    [`${prefix}/rates/TUR-250`]: (route, entry) => {
      expect(JSON.parse(entry.body)).toMatchObject({ prices: { retailerPrice: 64 }, expectedVersion: "version1", agentId: "" });
      price = 64;
      writes++;
      return route.fulfill({ json: { success: true } });
    },
  } });
  await page.clock.install();
  await page.goto(`${teamPage}/dashboard`);
  await page.getByRole("link", { name: "Open team catalogue" }).click();
  const card = page.getByRole("article");
  await expect(page).toHaveURL(`${teamPage}/catalogue`);
  await expect(card).toContainText("Turmeric · 250 g");
  await expect(card).toContainText("₹60 / chain");
  await expect(card).toContainText("₹15 / packet");
  await expect(card).toContainText("Blocked for this type");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(card).toContainText("Turmeric · 500 g");
  await expect(card).toContainText("Out of stock");
  await page.getByRole("searchbox", { name: "Search team catalogue" }).fill("TUR-250");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(card).toContainText("Turmeric · 250 g");
  await page.getByLabel("Rates for").selectOption(agent.agentId);
  await expect(card).toContainText("₹52 / chain");
  await expect(card).toContainText("Agent rate");
  await page.getByRole("link", { name: "Manage rates" }).click();
  await page.getByLabel("Category").selectOption("Whole Spices");
  await expect(page.getByRole("table")).toContainText("Admin ₹70");
  await page.getByLabel("Rates for").selectOption(agent.agentId);
  await page.getByRole("button", { name: "Edit rates" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Retailer", { exact: true })).toHaveAttribute("placeholder", /Team ₹60/);
  expect(network.requests.some(entry => entry.path === prefix + "/rates" && new URLSearchParams(entry.query).get("agentId") === agent.agentId)).toBe(true);
  await page.getByLabel("Rates for").selectOption("");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByText("Enter prices per chain (4 packets per chain).", { exact: true })).toBeVisible();
  await page.getByLabel("Retailer", { exact: true }).fill("64");
  await page.getByRole("button", { name: "Save rates" }).click();
  await expect.poll(() => writes).toBe(1);
  await page.getByRole("link", { name: "Open team catalogue" }).click();
  await expect(card).toContainText("₹64 / chain");
  price = 68;
  await page.clock.fastForward(31_000);
  await expect(card).toContainText("₹68 / chain");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator("main").evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  permitted = false;
  await page.getByRole("button", { name: "Refresh catalogue" }).click();
  await expect(page.getByRole("alert")).toContainText("You do not have permission");
  await expect(card).toHaveCount(0);
  expect(network.unknown).toEqual([]);
});

test("Team sidebar works as a mobile drawer and unwarranted team URLs stay outside the API", async ({ context, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const team = warehouse("TM-0000000000000045", "Mobile team");
  const outsider = "TM-0000000000000046";
  const prefix = `${path}/${team.warehouseId}`;
  const destination = `/employee/teams/${team.warehouseId}`;
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], permissions: {} } } }),
    [`${path}/teams`]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: {
      canViewDashboardSummary: true, canGetAllOrders: true,
    } } }),
    [`${prefix}/dashboard`]: route => route.fulfill({ json: { staff: { agents: 1, deliveryPartners: 1, employees: 0 },
      stores: 2, orders: [], sales: { orderValue: 42, collected: 0, outstanding: 42, awaitingVerification: 0 }, returns: 0, lowStock: 1 } }),
    [`${prefix}/orders`]: route => route.fulfill({ json: { orders: [{ orderId: "MOBILE-TEAM-ORDER", status: "CONFIRMED" }], pages: 1 } }),
  } });
  await page.goto(`/employee/teams/${outsider}/orders`);
  await expect(page).toHaveURL(destination + "/dashboard");
  await expect(page.getByRole("heading", { name: "Sales and collections" })).toBeVisible();
  expect(network.requests.some(request => request.path.includes(outsider))).toBe(false);
  const navigation = page.getByRole("navigation", { name: "Team navigation" });
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(navigation.getByRole("link", { name: "Mobile team" })).toHaveAttribute("aria-current", "location");
  await expect(navigation.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
  await expect(navigation.getByRole("link", { name: "Team Catalogue" })).toHaveCount(0);
  await navigation.getByRole("link", { name: "Orders" }).click();
  await expect(page).toHaveURL(destination + "/orders");
  await expect(navigation).toBeHidden();
  await expect(page.getByRole("heading", { name: /MOBILE-TEAM-ORDER/ })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(destination + "/orders");
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(navigation.getByRole("link", { name: "Orders" })).toHaveAttribute("aria-current", "page");
  await page.goto(destination + "/catalogue");
  await expect(page.getByText("This section is unavailable for your account.")).toBeVisible();
  expect(network.requests.some(request => request.path === `${prefix}/catalogue`)).toBe(false);
});

test("Team Product Sales switches between team transactions and current members’ history", async ({ context, page }) => {
  const team = warehouse("TM-0000000000000043", "Sales team");
  const prefix = `${path}/${team.warehouseId}`;
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], permissions: {} } } }),
    [`${path}/teams`]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: {
      canViewWarehouseReports: true, canViewTeamOrderHistory: true,
    } } }),
    [`${prefix}/product-sales`]: (route, entry) => {
      const params = new URLSearchParams(entry.query);
      const agentOptions = [{ agentId: "HISTORY-A", name: "Current member" }];
      if (params.get("agentId") === "HISTORY-B") return route.fulfill({ status: 400,
        json: { code: "TEAM_AGENT_FILTER", message: "Choose agents currently assigned to this team.", agentOptions } });
      const report = fixtureResponse("/admin/analytics/product-sales");
      report.data.agents = params.get("view") === "MEMBER_HISTORY" ? [] : [
        { agentId: "HISTORY-B", name: "Former member", orderValue: 200, quantity: 10, orders: 1 },
      ];
      return route.fulfill({ json: { ...report, agentOptions, agentId: params.get("agentId") } });
    },
  } });
  await page.goto(`/employee/teams/${team.warehouseId}/product-sales?agent=HISTORY-B`);
  await expect(page).not.toHaveURL(/agent=HISTORY-B/);
  const view = page.getByRole("combobox", { name: "Sales view" });
  await expect(view).toHaveValue("WORKSPACE");
  await expect(page.getByRole("button", { name: /Former member/ })).toBeDisabled();
  await page.getByText("Agents · All agents", { exact: true }).click();
  await expect(page.getByRole("checkbox", { name: /Current member/ })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /Former member/ })).toHaveCount(0);
  await page.getByText("Agents · All agents", { exact: true }).click();
  await view.selectOption("MEMBER_HISTORY");
  await expect(page.getByText(/Includes sales by current members/)).toBeVisible();
  await expect.poll(() => network.requests.some(request => request.path === `${prefix}/product-sales` &&
    new URLSearchParams(request.query).get("view") === "MEMBER_HISTORY")).toBe(true);
  await view.selectOption("WORKSPACE");
  await expect(page.getByText(/Includes sales by current members/)).toHaveCount(0);
});

test("Team cash filters omit a former member while keeping the saved team receipt", async ({ context, page }) => {
  const team = warehouse("TM-0000000000000044", "Cash team");
  const prefix = `${path}/${team.warehouseId}`;
  const receipt = { ...cash[0], orderId: "TEAM-CASH-RECEIPT", agentId: "TEAM-FORMER", agentName: "Former sales agent",
    collector: { role: "AGENT", id: "TEAM-FORMER", name: "Former sales agent" } };
  const earlier = { ...receipt, orderId: "EARLIER-CASH", agentId: "TEAM-CURRENT", agentName: "Current sales agent",
    collector: { role: "AGENT", id: "TEAM-CURRENT", name: "Current sales agent" }, status: "PENDING" };
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], permissions: {} } } }),
    [`${path}/teams`]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: { canVerifyPayments: true, canViewTeamOrderHistory: true } } }),
    [`${prefix}/team-filter-options`]: route => route.fulfill({ json: { agents: [{ agentId: "TEAM-CURRENT", name: "Current sales agent" }], partners: [] } }),
    [`${prefix}/cash-payments`]: (route, entry) => route.fulfill({ json: { ...fixtureResponse("/admin/cash-payments"),
      data: [new URLSearchParams(entry.query).get("view") === "MEMBER_HISTORY" ? earlier : receipt],
      agentOptions: [{ agentId: "TEAM-CURRENT", name: "Current sales agent" }] } }),
  } });
  await page.goto(`/employee/teams/${team.warehouseId}/cash`);
  await expect(page.getByText("TEAM-CASH-RECEIPT", { exact: true })).toBeVisible();
  const chooser = page.getByRole("combobox", { name: "Sales Agent", exact: true });
  await expect(chooser.getByRole("option", { name: /Current sales agent/ })).toHaveCount(1);
  await expect(chooser.getByRole("option", { name: /Former sales agent/ })).toHaveCount(0);
  const search = page.getByRole("textbox", { name: "Search payments" });
  await search.fill("Former sales agent");
  await expect(page.getByText("TEAM-CASH-RECEIPT", { exact: true })).toHaveCount(0);
  await search.fill("TEAM-CASH-RECEIPT");
  await expect(page.getByText("TEAM-CASH-RECEIPT", { exact: true })).toBeVisible();
  const scope = page.getByRole("combobox", { name: "Data scope" });
  await expect(scope).toHaveValue("WORKSPACE");
  await scope.selectOption("MEMBER_HISTORY");
  await expect(page.getByText("EARLIER-CASH", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reject", exact: true })).toHaveCount(0);
});

test("Team Leaders create, edit and confirm deletion of a team sales target", async ({ context, page }) => {
  const team = { warehouseId: "TM-0000000000000002", name: "Target team", status: "ACTIVE" };
  const prefix = `/api/warehouses/${team.warehouseId}`;
  let targets = [];
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], status: "ACTIVE", permissions: {} } } }),
    [`${path}/teams`]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: { canManageTeamTargets: true } } }),
    [prefix + "/targets"]: async (route, entry) => {
      if (entry.method === "POST") {
        const body = JSON.parse(entry.body);
        expect(body).toMatchObject({ type: "SALES", targetValue: 100.5, period: "DAILY" });
        targets = [{ ...body, _id: "target-one", assignedAgentIds: ["EAST-A"], editable: true, completedAgents: 0, teamRevision: 0,
          progress: { goalValue: 100.5, achievedValue: 60, remainingValue: 40.5, achievementPercent: 59.7 },
          agentProgress: [{ agentId: "EAST-A", name: "Agent A", achievedValue: 60, remainingValue: 40.5, achievementPercent: 59.7 }],
        }];
      }
      await route.fulfill({ json: { success: true, agents: [{ agentId: "EAST-A", name: "Agent A" }], targets } });
    },
    [prefix + "/targets/target-one"]: async (route, entry) => {
      const body = JSON.parse(entry.body);
      if (entry.method === "PATCH") {
        expect(body).toMatchObject({ name: "Revised target", targetValue: 80, expectedRevision: 0 });
        targets = [{ ...targets[0], ...body, teamRevision: 1,
          progress: { goalValue: 80, achievedValue: 60, remainingValue: 20, achievementPercent: 75 },
          agentProgress: [{ agentId: "EAST-A", name: "Agent A", achievedValue: 60, remainingValue: 20, achievementPercent: 75 }],
        }];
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
  const target = page.getByRole("article").filter({ hasText: "Original target" });
  await expect(target.getByText("₹40.50", { exact: true })).toBeVisible();
  await expect(target.getByRole("progressbar")).toHaveAttribute("value", "59.7");
  await page.getByRole("button", { name: "Edit target", exact: true }).click();
  await page.locator("article").getByLabel("Target name", { exact: true }).fill("Revised target");
  await page.locator("article").getByLabel("Goal (₹ per agent)", { exact: true }).fill("80");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Revised target" })).toBeVisible();
  const revised = page.getByRole("article").filter({ hasText: "Revised target" });
  await expect(revised.getByText("₹20.00", { exact: true })).toBeVisible();
  await expect(revised.getByRole("progressbar")).toHaveAttribute("value", "75");
  await revised.getByText("Progress by agent", { exact: true }).click();
  await expect(revised.getByRole("table").getByText("Agent A", { exact: false })).toBeVisible();
  await expect(revised.getByRole("table").getByText("75%", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Delete target", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete team target?" }).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Revised target" })).toBeVisible();
  await page.getByRole("button", { name: "Delete target", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete team target?" }).getByRole("button", { name: "Delete target", exact: true }).click();
  await expect(page.getByText("No team targets yet.")).toBeVisible();
});

test("Team Leader lands in the scoped workspace and only sees permitted tabs and actions", async ({ context, page }) => {
  const team = { warehouseId: "TM-0000000000000033", name: "Scoped sales team", status: "ACTIVE" };
  const prefix = `/api/warehouses/${team.warehouseId}`;
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], permissions: {} } } }),
    [`${path}/teams`]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: { canGetAllOrders: true, canViewTeamMembers: true } } }),
    [prefix + "/orders"]: route => route.fulfill({ json: { orders: [{ orderId: "SCOPE-ORDER", storeName: "Scope Store", status: "CONFIRMED" }], pages: 1 } }),
    [prefix + "/staff"]: (route, entry) => {
      expect(new URLSearchParams(entry.query).get("view")).toBe("assigned");
      return route.fulfill({ json: { staff: [{ id: "S-A", name: "Assigned Agent", code: "S-A", warehouseId: team.warehouseId }], total: 1 } });
    },
  } });
  await page.goto("/employee/dashboard");
  await expect(page).toHaveURL(`/employee/teams/${team.warehouseId}/orders`);
  await expect(page.getByRole("heading", { name: "Scope Store · SCOPE-ORDER" })).toBeVisible();
  const navigation = page.getByRole("navigation", { name: "Team navigation" });
  await expect(navigation.getByRole("link")).toHaveCount(4);
  for (const action of ["Cancel order", "Assign delivery", "Download invoice"]) {
    await expect(page.getByRole("button", { name: action, exact: true })).toHaveCount(0);
  }
  await navigation.getByRole("link", { name: "Members", exact: true }).click();
  await expect(page.getByText(/Assigned Agent/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Review removal", exact: true })).toHaveCount(0);
  expect(network.requests.some(r => r.path === "/admin/dashboard-summary")).toBe(false);
});

test("Team Orders applies member and date filters to results and CSV, then resets them", async ({ context, page }) => {
  const team = warehouse("TM-0000000000000047", "Filter team");
  const prefix = `${path}/${team.warehouseId}`;
  let exported;
  const reply = (orderId) => ({ orders: [{ orderId, storeName: "Test store", status: "CONFIRMED" }], total: 1, pages: 1 });
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], permissions: {} } } }),
    [`${path}/teams`]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: { canGetAllOrders: true } } }),
    [`${prefix}/team-filter-options`]: route => route.fulfill({ json: { agents: [
      { agentId: "FILTER-A", name: "Assigned agent", agentStatus: "ACTIVE" },
      { agentId: "FILTER-B", name: "Blocked agent", agentStatus: "BLOCKED" }],
      partners: [{ id: "filter-driver", name: "Assigned driver" }] } }),
    [`${prefix}/orders`]: (route, entry) => {
      const query = new URLSearchParams(entry.query);
      return route.fulfill({ json: reply(query.get("agentId") ? "FILTERED-ORDER" : "UNFILTERED-ORDER") });
    },
    [`${prefix}/orders/export`]: (route, entry) => {
      exported = Object.fromEntries(new URLSearchParams(entry.query));
      return route.fulfill({ body: "Order\nFILTERED-ORDER", contentType: "text/csv" });
    },
  } });
  await page.goto(`/employee/teams/${team.warehouseId}/orders`);
  await expect(page.getByRole("heading", { name: /UNFILTERED-ORDER/ })).toBeVisible();
  const status = page.getByLabel("Agent Status");
  const picker = page.getByLabel("Sales Agent");
  await expect(status).toHaveValue("ACTIVE");
  await expect(picker.getByRole("option", { name: /Blocked agent/ })).toHaveCount(0);
  await status.selectOption("BLOCKED");
  await expect(picker.getByRole("option", { name: /Blocked agent/ })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: /UNFILTERED-ORDER/ })).toBeVisible();
  await status.selectOption("ACTIVE");
  await page.getByLabel("Sales Agent").selectOption("FILTER-A");
  await page.getByLabel("Delivery Partner").selectOption("filter-driver");
  await page.getByLabel("Start date").fill("2026-11-12");
  await page.getByLabel("End date").fill("2026-11-12");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("heading", { name: /FILTERED-ORDER/, exact: false }).filter({ hasNotText: "UNFILTERED" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export filtered CSV" }).click();
  await download;
  expect(exported).toMatchObject({ agentId: "FILTER-A", partnerId: "filter-driver", from: "2026-11-12", to: "2026-11-12" });
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(page.getByRole("heading", { name: /UNFILTERED-ORDER/ })).toBeVisible();
  await expect(page.getByLabel("Sales Agent")).toHaveValue("");
});

test("Earlier orders shows member actions only after filtering and links to scoped bills", async ({ context, page }) => {
  const team = warehouse("TM-0000000000000941", "Earlier team");
  const prefix = path + "/" + team.warehouseId;
  const agent = { agentId: "PAST-A", name: "Current member" };
  const order = { agentId: agent.agentId, orderId: "OLD-ORDER", status: "CONFIRMED", storeName: "Earlier store", totalAmount: 100, dueAmount: 25 };
  let downloaded;
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], permissions: {} } } }),
    [path + "/teams"]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: {
      canGetAllOrders: true, canViewTeamOrderHistory: true, canModifyTeamOrderHistory: true, canAssignDelivery: true,
      canCancelOrders: true, canViewBills: true, canViewDeliveryCodes: true,
    } } }),
    [prefix + "/team-filter-options"]: route => route.fulfill({ json: { agents: [agent], partners: [] } }),
    [prefix + "/order-history"]: route => route.fulfill({ json: { orders: [order], page: 1, pages: 1, total: 1 } }),
    [prefix + "/bills"]: (route, entry) => {
      const query = new URLSearchParams(entry.query);
      const bills = query.get("billView") === "MEMBER_HISTORY" && query.get("agentId") === agent.agentId
        ? [{ ...order, id: "INV-A", invoiceNumber: "Earlier invoice", billAmount: 100 }] : [];
      return route.fulfill({ json: { bills, page: 1, pages: 1, total: bills.length } });
    },
    [prefix + "/invoice/OLD-ORDER"]: (route, entry) => {
      downloaded = Object.fromEntries(new URLSearchParams(entry.query));
      return route.fulfill({ body: "%PDF-1.7", contentType: "application/pdf" });
    },
  } });
  await page.goto("/employee/teams/" + team.warehouseId + "/order-history");
  await expect(page.getByText(/Earlier store/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await page.getByLabel("Sales Agent").selectOption(agent.agentId);
  await page.getByLabel("Start date").fill("2026-11-01");
  await page.getByLabel("End date").fill("2026-11-12");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("button", { name: "Cancel order" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Assign delivery" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Member delivery codes" })).toHaveAttribute("href", /teamFrom=2026-11-01&teamTo=2026-11-12/);
  await page.getByRole("link", { name: "Member bills" }).click();
  await expect(page.getByText(/Earlier invoice/)).toBeVisible();
  await expect(page.getByLabel("Start date")).toHaveValue("2026-11-01");
  await expect(page.getByLabel("End date")).toHaveValue("2026-11-12");
  await page.getByRole("button", { name: "Download invoice", exact: true }).click();
  await expect.poll(() => downloaded).toEqual({ agentId: agent.agentId, billView: "MEMBER_HISTORY" });
  await page.getByLabel("Data scope").selectOption("WORKSPACE");
  await expect(page.getByText(/No matching bills/)).toBeVisible();
});

test("Team Delivery Codes shows India placement dates and exports only the applied filters", async ({ context, page }) => {
  const team = warehouse("TM-0000000000000049", "Delivery code team");
  const prefix = `${path}/${team.warehouseId}`;
  const routePath = `${prefix}/delivery-codes`;
  const agent = { agentId: "CODE-A", name: "Assigned code agent" };
  const row = { orderId: "TEAM-CODE-A", agentId: agent.agentId, agentName: agent.name, storeName: "Code test store",
    consumerId: "TEAM-CODE-STORE", createdAt: "2026-11-11T18:30:00.000Z", status: "ASSIGNED" };
  const other = { ...row, orderId: "TEAM-CODE-B", agentId: "CODE-B", agentName: "Second code agent" };
  const historical = { ...row, orderId: "TEAM-CODE-EARLIER" };
  let exported;
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], permissions: {} } } }),
    [`${path}/teams`]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false,
      permissions: { canGetAllOrders: true, canViewDeliveryCodes: true, canViewTeamOrderHistory: true } } }),
    [`${prefix}/team-filter-options`]: route => route.fulfill({ json: {
      agents: [agent, { agentId: other.agentId, name: other.agentName }], partners: [],
    } }),
    [routePath]: (route, entry) => {
      const query = new URLSearchParams(entry.query);
      const filtered = query.get("agentId") === agent.agentId && query.get("from") === "2026-11-12" && query.get("to") === "2026-11-12";
      const orders = filtered ? [row] : [row, other];
      if (query.get("view") === "MEMBER_HISTORY") orders.push(historical);
      return route.fulfill({ json: { orders, total: orders.length, page: 1, pages: 1, pageSize: 25 } });
    },
    [`${routePath}/${row.orderId}/reveal`]: route => route.fulfill({ json: { deliveryCode: "012345" } }),
    [`${routePath}/${historical.orderId}/reveal`]: (route, entry) => {
      expect(new URLSearchParams(entry.query).get("view")).toBe("MEMBER_HISTORY");
      return route.fulfill({ json: { deliveryCode: "098765" } });
    },
    [`${routePath}/export`]: (route, entry) => {
      exported = JSON.parse(entry.body);
      return route.fulfill({ body: "%PDF-1.7", contentType: "application/pdf", headers: {
        "Content-Disposition": 'attachment; filename="delivery-codes-masked.pdf"', "X-Delivery-Code-Count": "1",
        "Access-Control-Expose-Headers": "Content-Disposition, X-Delivery-Code-Count",
      } });
    },
  } });
  await page.goto(`/employee/teams/${team.warehouseId}/delivery-codes`);
  const selected = page.getByRole("row", { name: `Delivery code for ${row.orderId}` });
  const second = page.getByRole("row", { name: `Delivery code for ${other.orderId}` });
  await expect(second).toBeVisible();
  await expect(selected.getByText("12 Nov 2026", { exact: true })).toBeVisible();
  await expect(selected.getByLabel("Code masked")).toBeVisible();
  await selected.getByRole("button", { name: "Reveal delivery code" }).click();
  await expect(selected.getByText("012345")).toBeVisible();
  await page.getByLabel("Sales Agent").selectOption(agent.agentId);
  await page.getByLabel("Start date").fill("2026-11-12");
  await page.getByLabel("End date").fill("2026-11-12");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(second).toHaveCount(0);
  await expect(selected.getByLabel("Code masked")).toBeVisible();
  await expect(page.getByRole("row", { name: "Delivery code for TEAM-CODE-EARLIER" })).toBeVisible();
  await expect(page.getByLabel("Data scope")).toHaveValue("MEMBER_HISTORY");
  await expect(page.getByRole("button", { name: "Reveal all", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export filtered delivery codes" });
  await expect(dialog.getByLabel("Include unmasked verification codes")).toHaveCount(0);
  await dialog.getByLabel("File format").selectOption("pdf");
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download masked export" }).click();
  expect((await download).suggestedFilename()).toBe("delivery-codes-masked.pdf");
  expect(exported).toMatchObject({ filters: { agentId: agent.agentId, view: "MEMBER_HISTORY", from: "2026-11-12", to: "2026-11-12" }, format: "pdf", unmasked: false });
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(second).toBeVisible();
  await expect(page.getByLabel("Sales Agent")).toHaveValue("");
  const scope = page.getByRole("combobox", { name: "Data scope" });
  await expect(scope).toHaveValue("WORKSPACE");
  await scope.selectOption("MEMBER_HISTORY");
  const earlier = page.getByRole("row", { name: `Delivery code for ${historical.orderId}` });
  await expect(earlier.getByLabel("Code masked")).toBeVisible();
  await earlier.getByRole("button", { name: "Reveal delivery code" }).click();
  await expect(earlier.getByText("098765")).toBeVisible();
  await scope.selectOption("WORKSPACE");
  await expect(earlier).toHaveCount(0);
});

test("Team locations distinguishes live and last-known GPS and clears protected readings on denial", async ({ context, page }) => {
  const team = warehouse("TM-0000000000000048", "Duty team");
  const prefix = `${path}/${team.warehouseId}`;
  let revoked = false, ended = false;
  const fix = { latitude: 22.51, longitude: 88.31, accuracy: 20, capturedAt: new Date().toISOString() };
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { teamWorkspaceId: team.warehouseId, employee: { ...employees[0], permissions: {} } } }),
    [`${path}/teams`]: route => route.fulfill({ json: { admin: false, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, warehouse: team, admin: false, permissions: { canTrackAgentLocations: true } } }),
    [`${prefix}/team-locations`]: route => revoked ? route.fulfill({ status: 403, json: { message: "Location access revoked." } })
      : route.fulfill({ json: { observedAt: fix.capturedAt, members: [
        { id: "AGENT-LIVE", name: "Working agent", role: "AGENT", availability: ended ? "OFF_DUTY" : "ON_DUTY", locationState: ended ? "LAST_KNOWN" : "LIVE", lastLocation: fix, shiftId: "shift1" },
        { id: "AGENT-END", name: "Finished agent", role: "AGENT", availability: "OFF_DUTY", locationState: "LAST_KNOWN", lastLocation: fix },
        { id: "DRIVER", name: "Team driver", role: "DELIVERY_PARTNER", availability: "ACTIVE_ACCOUNT", locationState: "NOT_TRACKED", lastLocation: null },
      ] } }),
    [`${prefix}/team-locations/AGENT/shift1/track`]: route => route.fulfill({ json: {
      shift: { startedAt: fix.capturedAt, endedAt: ended ? fix.capturedAt : null }, points: [fix, { ...fix, latitude: 22.52 }], metres: 1100, segments: [[0, 1]],
    } }),
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/employee/teams/${team.warehouseId}/locations`);
  await expect(page.getByRole("article").filter({ hasText: "Working agent" }).getByText("Live", { exact: true })).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "Finished agent" }).getByText("Last known", { exact: true })).toBeVisible();
  await expect(page.getByText("GPS unavailable for delivery partners", { exact: true })).toBeVisible();
  await page.getByLabel("Team member").selectOption("AGENT:AGENT-LIVE");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "View duty route" }).click();
  await expect(page.getByText(/1.10 km estimated/)).toBeVisible();
  await expect(page.locator(".leaflet-overlay-pane path")).toHaveCount(3);
  await expect(page.getByText(/– On duty/)).toBeVisible();
  ended = true;
  await page.getByRole("button", { name: "Refresh locations" }).click();
  await expect(page.getByRole("article")).toContainText("Off duty");
  await expect(page.getByText(/– On duty/)).toHaveCount(0);
  await expect(page.getByText(/1.10 km estimated/)).toBeVisible();
  revoked = true;
  await page.getByRole("button", { name: "Refresh locations" }).click();
  await expect(page.getByRole("alert")).toHaveText("Location access revoked.");
  await expect(page.getByRole("region", { name: "Agent location map" })).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("Admin saves explicit grants in Team settings", async ({ context, page }) => {
  const team = { warehouseId: "TM-0000000000000034", name: "Editable grants", status: "ACTIVE", teamLeader: employees[0]._id, revision: 0 };
  const prefix = `/api/warehouses/${team.warehouseId}`;
  let saved;
  await installFixtures(context, { overrides: {
    [prefix]: (route, entry) => {
      if (entry.method === "PATCH") { saved = JSON.parse(entry.body); Object.assign(team, { teamGrants: saved.teamGrants, revision: 1 }); }
      return route.fulfill({ json: { success: true, team: true, warehouse: team, admin: true } });
    },
  } });
  await page.goto(`/admin/teams/${team.warehouseId}/settings`);
  const cancel = page.getByRole("checkbox", { name: "Cancel team orders", exact: true });
  await expect(cancel).toBeChecked();
  await cancel.uncheck();
  await page.getByRole("button", { name: "Save team settings" }).click();
  await expect.poll(() => saved?.teamGrants).toMatchObject({ canCancelOrders: false, canViewTeamMembers: true });
  await expect(cancel).not.toBeChecked();
});

test("Delegated office staff can confirm team orders and see codes without unrelated actions", async ({ context, page }) => {
  const team = warehouse("TM-0000000000000411", "Office team");
  const prefix = path + "/" + team.warehouseId;
  const permissions = { canViewTeamDetails: true, canOperateTeamOrders: true, canGetAllOrders: true, canConfirmOrders: true, canViewDeliveryCodes: true };
  let confirmed = false;
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions } } }),
    [path + "/teams"]: route => route.fulfill({ json: { viewer: true, warehouses: [team] } }),
    [prefix]: route => route.fulfill({ json: { team: true, viewer: true, warehouse: team, admin: false, permissions } }),
    [prefix + "/team-filter-options"]: route => route.fulfill({ json: { agents: [], partners: [] } }),
    [prefix + "/orders"]: route => route.fulfill({ json: { page: 1, pages: 1, total: 1, counts: { PLACED: confirmed ? 0 : 1 },
      orders: [{ orderId: "DELEGATED", storeName: "Market store", status: confirmed ? "CONFIRMED" : "PLACED", totalAmount: 95, dueAmount: 95 }] } }),
    [prefix + "/orders/DELEGATED/confirm"]: route => {
      confirmed = true;
      return route.fulfill({ json: { success: true, message: "Confirmed" } });
    },
  } });
  await page.goto("/employee/teams/" + team.warehouseId + "/orders");
  await expect(page.getByRole("link", { name: "Delivery Codes" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Team settings|Agent mapping/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await page.getByRole("button", { name: "Confirm order", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm order", exact: true }).click();
  await expect(page.getByRole("article")).toContainText("CONFIRMED");
});

test("Team details viewer switches between summaries and reads a team without management actions", async ({ context, page }) => {
  const team = { warehouseId: "TM-0000000000000491", name: "River team", summary: { orders: 12, delivered: 8, value: 500, due: 22 } };
  const second = { ...team, warehouseId: "TM-0000000000000492", name: "Hill team" };
  const prefix = path + "/" + team.warehouseId;
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions: { canViewTeamDetails: true } } } }),
    [path + "/teams"]: route => route.fulfill({ json: { viewer: true, warehouses: [team, second] } }),
    [prefix]: route => route.fulfill({ json: { team: true, viewer: true, warehouse: team, admin: false,
      permissions: { canViewTeamDetails: true, canViewDashboardSummary: true, canGetAllOrders: true } } }),
    [prefix + "/team-filter-options"]: route => route.fulfill({ json: { agents: [], partners: [] } }),
    [prefix + "/dashboard"]: route => route.fulfill({ json: { staff: { agents: 1, deliveryPartners: 1, employees: 0 },
      stores: 1, orders: [], sales: { orderValue: 125, collected: 0, outstanding: 125, awaitingVerification: 0 }, returns: 0, lowStock: 0 } }),
    [prefix + "/targets"]: route => route.fulfill({ json: { agents: [], targets: [] } }),
  } });
  await page.goto("/employee/teams");
  await expect(page.getByRole("button", { name: "Team details" }).first()).toBeVisible();
  await expect(page.getByText("24", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Team", exact: true }).selectOption(team.warehouseId);
  await expect(page.getByRole("link", { name: /Hill team/ })).toHaveCount(0);
  await expect(page.getByText("12", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: /River team/ }).click();
  await expect(page.getByText("Verified collections", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Team settings|Agent mapping|Delivery Codes/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Targets", exact: true }).click();
  await expect(page.getByText("No team targets yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create target" })).toHaveCount(0);
});

test("Attendance switches from agents to delivery partners with scoped activity", async ({ context, page }) => {
  await installFixtures(context, { overrides: {
    "/admin/agent-duty": route => route.fulfill({ json: { shifts: [], agents: [], total: 0, pages: 1 } }),
    "/admin/delivery-duty": route => route.fulfill({ json: { shifts: [{ id: "test", agentId: "DP:1", name: "River driver",
      startedAt: new Date().toISOString(), open: true, activity: { orders: 4, collections: 2 } }], agents: [], total: 1, pages: 1 } }),
  } });
  await page.goto("/admin/agent-duty");
  await page.getByRole("combobox", { name: "Staff type" }).selectOption("delivery");
  await expect(page.getByText("River driver")).toBeVisible();
  await expect(page.getByText("4 deliveries completed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show live map" })).toHaveCount(0);
});

test("ordinary employees cannot open team details by URL", async ({ context, page }) => {
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions: {} } } }),
  } });
  await page.goto("/employee/teams");
  await expect(page).toHaveURL(/\/employee\/?$/);
  await expect(page.getByRole("button", { name: "Team details" })).toHaveCount(0);
  expect(network.requests.some(request => request.path.startsWith(path + "/teams"))).toBe(false);
});
