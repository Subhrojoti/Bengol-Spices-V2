import { test, expect } from "@playwright/test";
import { installFixtures, employees, agents, stores, orders } from "./admin-fixtures.mjs";
import { workspaceFixture } from "./order-workspace-fixtures.mjs";

const setup = async (context, { role = "ADMIN", allowed = true, overrides = {} } = {}) => {
  const rows = structuredClone(orders.slice(0, 80)); rows.at(-1).status = "CANCELLED";
  const reveals = Object.fromEntries(rows.map(order => [`/admin/delivery-codes/${order.orderId}/reveal`, route => route.fulfill(["DELIVERED", "CANCELLED"].includes(order.status)
    ? { status: 409, json: { message: "This order is no longer active. Refresh the delivery-code list." } }
    : { json: { success: true, consumerId: order.consumerId, orderId: order.orderId, deliveryCode: "654321" } })]));
  const network = await installFixtures(context, { role, overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], permissions: { canGetAllOrders: true, canViewDeliveryCodes: allowed } } } }),
    "/admin/delivery-codes": (route, entry) => route.fulfill({ json: workspaceFixture(new URL(`${entry.path}${entry.query}`, "https://api.bengolspices.com"), rows.filter(row => !["DELIVERED", "CANCELLED"].includes(row.status)), stores, agents) }),
    "/admin/delivery-codes/options": (route, entry) => {
      const type = new URLSearchParams(entry.query).get("type");
      const option = type === "agent" ? { value: agents[0].agentId, label: agents[0].name } : { value: stores[0].consumerId, label: stores[0].storeName };
      return route.fulfill({ json: { options: [option] } });
    },
    ...reveals, ...overrides,
  } });
  return { rows, network };
};

test.beforeEach(({ page }) => { page.__codeErrors = []; page.on("pageerror", error => page.__codeErrors.push(error.message)); });
test.afterEach(({ page }) => expect(page.__codeErrors).toEqual([]));

for (const [width, role] of [[390, "EMPLOYEE"], [1440, "ADMIN"]]) test(`active delivery-code lookup is deliberate, paged and fits ${width}px for ${role}`, async ({ context, page }) => {
  const { network } = await setup(context, { role });
  if (width === 1440) await context.addInitScript(() => localStorage.setItem("bengol:theme", "dark"));
  await page.setViewportSize({ width, height: 1000 });
  const base = role === "EMPLOYEE" ? "/employee" : "/admin";
  await page.goto(`${base}/order-management`);
  await page.getByRole("button", { name: "Delivery codes", exact: true }).click();
  await expect(page.getByRole("region", { name: "Active order delivery codes" })).toBeVisible();
  const row = page.getByRole("row", { name: `Delivery code for ${orders[0].orderId}`, exact: true });
  await expect(row).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(25);
  await expect(page.getByRole("columnheader", { name: "Store phone" })).toBeVisible();
  if (role === "EMPLOYEE") await expect(page.getByRole("button", { name: "Reveal all", exact: true })).toHaveCount(0);
  await expect(page.getByText("Delivered", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Cancelled", { exact: true })).toHaveCount(0);
  expect(network.requests.filter(r => r.path.endsWith("/reveal"))).toEqual([]);
  await row.getByRole("button", { name: "Reveal delivery code", exact: true }).click();
  await expect(row.getByText("654321", { exact: true })).toBeVisible();
  await page.screenshot({ path: `.admin-audit.local/active-delivery-codes-${width}.png`, fullPage: false });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await row.getByRole("button", { name: "Hide code", exact: true }).click();
  await expect(row.getByText("654321", { exact: true })).toHaveCount(0);
  await row.getByRole("button", { name: "Reveal delivery code", exact: true }).click();
  await expect(row.getByText("654321", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(row).toHaveCount(0); await expect(page.getByText("654321", { exact: true })).toHaveCount(0);
  expect(network.unknown).toEqual([]);
});

test("active-code filters search globally and keep completed statuses out of the selector", async ({ context, page }) => {
  const { network } = await setup(context);
  await page.goto("/admin/order-management?view=codes");
  await page.getByLabel("Search active delivery codes").fill(orders[0].orderId);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.getByText("1 active order", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Active delivery status").getByRole("option", { name: "Delivered", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Active delivery status").getByRole("option", { name: "Cancelled", exact: true })).toHaveCount(0);
  await page.getByLabel("Active delivery status").selectOption("ASSIGNED");
  await expect(page.getByText("No active orders match these filters.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(25);
  await page.getByRole("button", { name: "Agent filter" }).click();
  await page.getByRole("option", { name: agents[0].name, exact: true }).click();
  await page.getByRole("button", { name: "Store filter" }).click();
  await page.getByRole("option", { name: stores[0].storeName, exact: true }).click();
  expect(network.requests.some(r => r.path === "/admin/delivery-codes" && new URLSearchParams(r.query).get("q") === orders[0].orderId)).toBe(true);
  await expect.poll(() => network.requests.some(r => {
    const query = new URLSearchParams(r.query);
    return r.path === "/admin/delivery-codes" && query.get("agentId") === agents[0].agentId && query.get("consumerId") === stores[0].consumerId;
  })).toBe(true);
  expect(network.requests.filter(r => r.path.endsWith("/reveal"))).toEqual([]);
  expect(network.unknown).toEqual([]);
});

test("an Employee without code permission cannot open the lookup or trigger code requests", async ({ context, page }) => {
  const { network } = await setup(context, { role: "EMPLOYEE", allowed: false });
  await page.goto("/employee/order-management?view=codes");
  await expect(page.getByRole("button", { name: "All orders", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delivery codes", exact: true })).toHaveCount(0);
  expect(network.requests.filter(r => r.path.startsWith("/admin/delivery-codes"))).toEqual([]);
});

test("an order completed after lookup is not revealed and is removed on refresh", async ({ context, page }) => {
  const { rows, network } = await setup(context);
  await page.goto("/admin/order-management?view=codes");
  const row = page.getByRole("row", { name: `Delivery code for ${orders[0].orderId}`, exact: true });
  await expect(row).toBeVisible(); rows[0].status = "DELIVERED";
  await row.getByRole("button", { name: "Reveal delivery code", exact: true }).click();
  await expect(page.getByText("This order is no longer active. Refresh the delivery-code list.", { exact: true })).toBeVisible();
  await expect(row).toHaveCount(0); await expect(page.getByText("654321", { exact: true })).toHaveCount(0);
  expect(network.unknown).toEqual([]);
});

test("failed lookup reads can retry and a late reveal cannot disclose a previous filter's code", async ({ context, page }) => {
  let calls = 0;
  let finishReveal;
  const revealFinished = new Promise(resolve => { finishReveal = resolve; });
  const { network } = await setup(context, { overrides: {
    "/admin/delivery-codes": (route, entry) => {
      if (++calls === 1) return route.fulfill({ status: 503, json: { message: "Synthetic lookup unavailable" } });
      return route.fulfill({ json: workspaceFixture(new URL(`${entry.path}${entry.query}`, "https://api.bengolspices.com"), orders.filter(row => !["DELIVERED", "CANCELLED"].includes(row.status)), stores, agents) });
    },
    [`/admin/delivery-codes/${orders[0].orderId}/reveal`]: async route => { try { await new Promise(resolve => setTimeout(resolve, 600)); await route.fulfill({ json: { deliveryCode: "654321" } }); } finally { finishReveal(); } },
  } });
  await page.goto("/admin/order-management?view=codes");
  await page.getByRole("button", { name: "Retry active orders", exact: true }).click();
  const row = page.getByRole("row", { name: `Delivery code for ${orders[0].orderId}`, exact: true });
  await expect(row).toBeVisible(); await row.getByRole("button", { name: "Reveal delivery code", exact: true }).click();
  await page.getByLabel("Search active delivery codes").fill(orders[1].orderId);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.getByRole("row", { name: `Delivery code for ${orders[1].orderId}`, exact: true })).toBeVisible();
  await revealFinished;
  await expect(page.getByText("654321", { exact: true })).toHaveCount(0);
  expect(network.unknown).toEqual([]);
});

test("bulk reveal is confirmed across pages and sensitive state clears on Hide All, filters and session change", async ({ context, page }) => {
  const ordersForCodes = orders.slice(0, 80).filter(row => !["CANCELLED", "DELIVERED"].includes(row.status));
  const { network, rows } = await setup(context, { overrides: {
    "/admin/delivery-codes/reveal-all": (route, entry) => {
      const body = JSON.parse(entry.body);
      const filtered = rows.filter(row => !["CANCELLED", "DELIVERED"].includes(row.status) && (!body.filters.q || row.orderId.includes(body.filters.q)));
      return route.fulfill({ json: { count: filtered.length, codes: filtered.map(row => ({ orderId: row.orderId, deliveryCode: "001234" })) } });
    },
  } });
  const total = rows.filter(row => !["CANCELLED", "DELIVERED"].includes(row.status)).length;
  expect(total).toBeGreaterThan(25);
  await page.goto("/admin/order-management?view=codes");
  const reveal = () => page.getByRole("button", { name: "Reveal all", exact: true }).click();
  const confirm = () => page.getByRole("button", { name: "Reveal all codes", exact: true }).click();
  await reveal();
  await expect(page.getByRole("dialog")).toContainText(`Reveal ${total} codes across all matching pages.`);
  expect(network.requests.filter(request => request.path.endsWith("/reveal-all"))).toHaveLength(0);
  await confirm();
  await expect(page.getByText("001234", { exact: true })).toHaveCount(25);
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page.getByText("001234", { exact: true })).toHaveCount(Math.min(25, total - 25));
  await page.getByRole("button", { name: "Hide all", exact: true }).click();
  await expect(page.getByText("001234", { exact: true })).toHaveCount(0);
  await page.getByLabel("Search active delivery codes").fill(ordersForCodes[0].orderId);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await reveal(); await confirm();
  await expect(page.getByText("001234", { exact: true })).toHaveCount(1);
  const posted = network.requests.filter(request => request.path.endsWith("/reveal-all")).map(request => JSON.parse(request.body));
  expect(posted.at(-1)).toMatchObject({ confirmed: true, expectedCount: 1, filters: { q: ordersForCodes[0].orderId } });
  expect(posted[0].filters.page).toBeUndefined();
  await page.evaluate(() => window.dispatchEvent(new Event("admin:session-changed")));
  await expect(page.getByText("001234", { exact: true })).toHaveCount(0);
  await reveal(); await confirm();
  await expect(page.getByText("001234", { exact: true })).toHaveCount(1);
  await page.getByLabel("Search active delivery codes").fill(ordersForCodes[1].orderId);
  await expect(page.getByText("001234", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain("001234");
});

test("delivery-code exports default to masking and confirm an explicit unmasked PDF request", async ({ context, page }) => {
  const { network } = await setup(context, { overrides: {
    "/admin/delivery-codes/export": (route, entry) => {
      const { format, unmasked } = JSON.parse(entry.body);
      return route.fulfill({ contentType: format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        body: format === "pdf" ? "%PDF-1.4 preview" : "PK preview",
        headers: { "Content-Disposition": `attachment; filename="delivery-codes-Main-2026-12-03-${unmasked ? "unmasked" : "masked"}.${format}"`,
          "X-Delivery-Code-Count": "1", "Access-Control-Expose-Headers": "Content-Disposition, X-Delivery-Code-Count" } });
    },
  } });
  await page.goto("/admin/order-management?view=codes");
  await page.getByLabel("Search active delivery codes").fill(orders[0].orderId);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  const exportButton = page.getByRole("button", { name: "Export", exact: true });
  await exportButton.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Include unmasked verification codes")).not.toBeChecked();
  const masked = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download masked export" }).click();
  expect((await masked).suggestedFilename()).toContain("masked.xlsx");
  await exportButton.click();
  await dialog.getByLabel("File format").selectOption("pdf");
  await dialog.getByLabel("Include unmasked verification codes").check();
  await expect(dialog).toContainText("1 unmasked delivery code");
  const unmasked = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export unmasked codes" }).click();
  expect((await unmasked).suggestedFilename()).toContain("unmasked.pdf");
  const requests = network.requests.filter(item => item.path.endsWith("/delivery-codes/export")).map(item => JSON.parse(item.body));
  expect(requests.map(({ format, unmasked }) => [format, unmasked])).toEqual([["xlsx", false], ["pdf", true]]);
  expect(requests[1]).toMatchObject({ confirmed: true, expectedCount: 1, filters: { q: orders[0].orderId } });
});
