import { test, expect } from "@playwright/test";
import { installFixtures, employees, tokenFor, orders } from "./admin-fixtures.mjs";

const employee = { ...employees[0], status: "ACTIVE", permissions: { canViewDashboardSummary: true, canGetAllOrders: true } };
const setup = (context, options = {}) => installFixtures(context, { role: "EMPLOYEE", ...options, overrides: {
  "/auth/employee/login": (route) => route.fulfill({ json: { success: true, token: tokenFor("EMPLOYEE") } }),
  "/employee/profile": (route) => route.fulfill({ json: { success: true, employee } }),
  ...options.overrides,
} });

test("Employee login renders the header and its Profile menu without the full-page error", async ({ context, page }) => {
  const network = await setup(context, { authenticated: false });
  await page.goto("/employee/login");
  await page.locator('input[name="employeeId"]').fill(employee.employeeId);
  await page.locator('input[name="password"]').fill("SyntheticEmployeePassword1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/employee\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Dashboard", exact: true }).first()).toBeVisible();
  await expect(page.getByText("Ooops.", { exact: true })).toHaveCount(0);
  await page.locator("header").getByRole("button", { name: new RegExp(employee.name) }).click();
  await page.getByRole("menuitem", { name: "Profile", exact: true }).click();
  await expect(page).toHaveURL(/\/employee\/profile$/);
  await expect(page.getByRole("heading", { name: "Your access", exact: true })).toBeVisible();
  expect(network.unknown).toEqual([]);
});

test("Team Leader sign-in opens the assigned team dashboard directly", async ({ context, page }) => {
  const warehouse = { warehouseId: "TM-00000000000000F1", name: "Ledger team", status: "ACTIVE" };
  const prefix = `/api/warehouses/${warehouse.warehouseId}`;
  const network = await setup(context, { authenticated: false, overrides: {
    "/auth/employee/login": route => route.fulfill({ json: { success: true, token: tokenFor("EMPLOYEE"), teamWorkspaceId: warehouse.warehouseId } }),
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employee, permissions: {} }, teamWorkspaceId: warehouse.warehouseId } }),
    "/api/warehouses/teams": route => route.fulfill({ json: { admin: false, warehouses: [warehouse] } }),
    [prefix]: route => route.fulfill({ json: { warehouse, team: true, admin: false, permissions: { canViewDashboardSummary: true } } }),
    [`${prefix}/dashboard`]: route => route.fulfill({ json: { staff: { agents: 2, deliveryPartners: 1, employees: 0 },
      stores: 3, orders: [], sales: { orderValue: 42, collected: 0, outstanding: 42, awaitingVerification: 0 }, returns: 0, lowStock: 1 } }),
  } });
  const locations = [];
  page.on("framenavigated", frame => { if (frame === page.mainFrame()) locations.push(new URL(frame.url()).pathname); });
  await page.goto("/employee/login");
  await page.getByLabel("Employee ID").fill(employee.employeeId);
  await page.getByLabel("Password", { exact: true }).fill("SyntheticEmployeePassword1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`/employee/teams/${warehouse.warehouseId}/dashboard`);
  await expect(page.getByText("Sales value", { exact: true })).toBeVisible();
  expect(locations).not.toContain("/employee/dashboard");
  expect(network.requests.some(request => request.path === "/admin/dashboard-summary")).toBe(false);
});

test("Team Leader reload retains the deep link and sends a revoked session to Employee sign-in", async ({ context, page }) => {
  const warehouse = { warehouseId: "TM-00000000000000F2", name: "Order team", status: "ACTIVE" };
  const prefix = `/api/warehouses/${warehouse.warehouseId}`;
  const teamUrl = `/employee/teams/${warehouse.warehouseId}/orders?review=latest`;
  let revoked = false;
  const network = await setup(context, { overrides: {
    "/employee/profile": route => revoked ? route.fulfill({ status: 401, json: { message: "Session expired. Please log in again." } })
      : route.fulfill({ json: { employee: { ...employee, permissions: {} }, teamWorkspaceId: warehouse.warehouseId } }),
    "/api/warehouses/teams": route => route.fulfill({ json: { admin: false, warehouses: [warehouse] } }),
    [prefix]: route => route.fulfill({ json: { warehouse, team: true, admin: false, permissions: { canGetAllOrders: true } } }),
    [`${prefix}/orders`]: route => route.fulfill({ json: { orders: [
      { orderId: "REFRESH-ORDER", storeName: "Test store", status: "CONFIRMED" },
    ], pages: 1 } }),
  } });
  const order = page.getByRole("heading", { name: /REFRESH-ORDER/ });
  await page.goto(teamUrl);
  await expect(order).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(teamUrl);
  await expect(order).toBeVisible();
  expect(network.requests.filter(request => request.path === "/employee/profile").every(request => request.authorization?.startsWith("Bearer "))).toBe(true);
  revoked = true;
  await page.reload();
  await expect(page).toHaveURL("/employee/login");
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("employeeToken"))).toBeNull();
});

test("an in-app Employee link opens the dedicated portal before a session is stored", async ({ context, page, baseURL }) => {
  await setup(context, { authenticated: false });
  // Serve the local bundle on both hostnames. Neither host contacts production.
  await context.route(/^https:\/\/(www|employee)\.bengolspices\.com\//, async route => {
    const { pathname, search } = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: baseURL + pathname + search }) });
  });
  const mainTab = await context.newPage();
  await mainTab.goto("https://www.bengolspices.com/admin/login");
  await page.goto("https://www.bengolspices.com/admin/login");
  await page.getByRole("link", { name: "Employee sign in" }).click();
  await expect(page).toHaveURL("https://employee.bengolspices.com/employee/login");
  await page.getByLabel("Employee ID").fill(employee.employeeId);
  await page.getByLabel("Password", { exact: true }).fill("SyntheticEmployeePassword1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("https://employee.bengolspices.com/employee/dashboard");
  expect(await mainTab.evaluate(() => localStorage.getItem("employeeToken"))).toBeNull();
  await page.reload();
  await expect(page.getByText("Verified Collections", { exact: true })).toBeVisible();
  await expect(page).toHaveURL("https://employee.bengolspices.com/employee/dashboard");
});

for (const [label, credential] of [["expired", tokenFor("EMPLOYEE", { exp: 1 })], ["wrong-role", tokenFor("AGENT")]]) {
  test(`Employee routes reject an invalid credential (${label})`, async ({ context, page }) => {
    const network = await setup(context, { authenticated: false });
    await context.addInitScript(token => {
      if (sessionStorage.getItem("credentialInjected")) return;
      sessionStorage.setItem("credentialInjected", "yes");
      localStorage.setItem("employeeToken", token);
      localStorage.setItem("agentToken", "separate-agent");
    }, credential);
    await page.goto("/employee/teams/TM-00000000000000F1/orders");
    await expect(page).toHaveURL("/employee/login");
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    expect(network.requests.some(r => r.path === "/employee/profile")).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem("agentToken"))).toBe("separate-agent");
  });
}

test("bare Employee landing and reload render the account with its permitted navigation", async ({ context, page }) => {
  const network = await setup(context);
  await page.goto("/employee");
  await expect(page.getByRole("heading", { name: "Your access", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Keep menu open", exact: true }).click();
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/employee\/order-management$/);
  await expect(page.getByRole("button", { name: "All orders", exact: true })).toBeVisible();
  expect(network.unknown).toEqual([]);
});

test("Employee sign-out revokes the current session without clearing another panel's session", async ({ context, page }) => {
  const path = "/auth/employee/logout";
  const network = await setup(context, { overrides: { [path]: route => route.fulfill({ json: { success: true } }) } });
  await page.goto("/employee/profile");
  await expect(page.getByRole("heading", { name: "Your access", exact: true })).toBeVisible();
  const token = await page.evaluate(() => {
    localStorage.setItem("adminToken", "separate-admin");
    return localStorage.getItem("employeeToken");
  });
  await page.locator("header").getByRole("button", { name: new RegExp(employee.name) }).click();
  await page.getByRole("menuitem", { name: "Log out", exact: true }).click();
  await expect(page).toHaveURL(/\/employee\/login$/);
  await expect.poll(() => network.requests.find(request => request.path === path)?.authorization).toBe(`Bearer ${token}`);
  expect(await page.evaluate(() => [localStorage.getItem("employeeToken"), localStorage.getItem("permissions"), localStorage.getItem("adminToken")])).toEqual([null, null, "separate-admin"]);
  expect(network.unknown).toEqual([]);
});

test("a scheduled permission-change sign-out cannot revoke a replacement Employee login", async ({ context, page }) => {
  const path = "/auth/employee/logout";
  let changeAccess = false;
  const network = await setup(context, { overrides: {
    "/employee/profile": route => route.fulfill({ json: {
      success: true,
      employee: changeAccess ? { ...employee, permissions: { canGetAllOrders: true } } : employee,
    } }),
    [path]: route => route.fulfill({ json: { success: true } }),
  } });
  await page.clock.install();
  await page.goto("/employee/dashboard");
  await expect(page.getByText("Verified Collections", { exact: true })).toBeVisible();
  changeAccess = true;
  await page.clock.runFor(45000);
  await expect(page.getByText(/Your access permissions were updated/)).toBeVisible();
  const replacement = tokenFor("EMPLOYEE", { id: "replacement-employee" });
  await page.evaluate(token => localStorage.setItem("employeeToken", token), replacement);
  await page.clock.runFor(3100);
  await expect(page).toHaveURL(/\/employee\/dashboard$/);
  expect(await page.evaluate(() => localStorage.getItem("employeeToken"))).toBe(replacement);
  expect(network.requests.some(request => request.path === path)).toBe(false);
});

test("Employee permission restrictions remain enforced after the header renders", async ({ context, page }) => {
  await setup(context, { overrides: { "/employee/profile": (route) => route.fulfill({ json: { success: true, employee: { ...employee, permissions: { canGetAllOrders: true } } } }) } });
  await page.goto("/employee");
  await expect(page.getByRole("heading", { name: "Your access", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dashboard", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Orders", exact: true })).toBeVisible();
  await page.goto("/employee/dashboard");
  await expect(page.getByText("Access Restricted", { exact: true })).toBeVisible();
});

test("Employee downloads an invoice as a PDF through its existing bearer-authenticated API request", async ({ context, page }) => {
  const order = orders[0], path = `/api/invoice/download/${order.orderId}`;
  const network = await setup(context, { overrides: { [path]: (route) => route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\nsynthetic invoice" }) } });
  await page.goto("/employee/order-management?view=store");
  await page.getByRole("button", { name: "Select Test Store 1 CS2026-0001", exact: true }).click();
  const card = page.locator(`#order-${order._id}`); await card.getByRole("button", { name: new RegExp(order.orderId) }).click();
  const download = page.waitForEvent("download"); await card.getByRole("button", { name: "Invoice", exact: true }).click();
  expect((await download).suggestedFilename()).toBe(`${order.orderId}.pdf`);
  expect(network.requests.find((request) => request.path === path).authorization).toMatch(/^Bearer /);
  expect(network.unknown).toEqual([]);
});

test("Employee invoice network failures show a retry message without claiming the invoice is absent", async ({ context, page }) => {
  const order = orders[0], path = `/api/invoice/download/${order.orderId}`;
  await setup(context, { overrides: { [path]: (route) => route.abort("failed") } });
  await page.goto("/employee/order-management?view=store");
  await page.getByRole("button", { name: "Select Test Store 1 CS2026-0001", exact: true }).click();
  const card = page.locator(`#order-${order._id}`); await card.getByRole("button", { name: new RegExp(order.orderId) }).click();
  await card.getByRole("button", { name: "Invoice", exact: true }).click();
  await expect(page.getByText("Could not download the invoice. Check your connection and try again.", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Invoice", exact: true })).toBeEnabled();
  await expect(page).toHaveURL(/\/employee\/order-management\?view=store$/);
});
