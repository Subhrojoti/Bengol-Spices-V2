import { test, expect } from "@playwright/test";
import { installFixtures, employees, cash, stores, agents, orders } from "./admin-fixtures.mjs";

const bill = { id: "123456789012345678901234", invoiceNumber: "BS/26-27/1", orderId: orders[0].orderId, consumerId: stores[0].consumerId, storeName: "Original Store Name", agentId: agents[0].agentId, agentName: agents[0].name, invoiceDate: "2026-11-01T06:00:00Z", status: "CONFIRMED", billAmount: 200, paidAmount: 50, dueAmount: 150 };
const combinedName = "bengol-invoices-2026-12-03-sample-combined.pdf";
const overrides = {
  "/admin/bills": (route, entry) => { const page = Number(new URLSearchParams(entry.query).get("page") || 1); return route.fulfill({ json: { bills: [{ ...bill, invoiceNumber: page === 2 ? "BS/26-27/27" : bill.invoiceNumber }], page, pages: 2, total: 27, summary: { billAmount: 5400, dueAmount: 4050 } } }); },
  "/admin/bills/options": (route, entry) => { const type = new URLSearchParams(entry.query).get("type"); return route.fulfill({ json: { options: [{ value: type === "agent" ? agents[0].agentId : stores[0].consumerId, label: type === "agent" ? agents[0].name : stores[0].storeName }] } }); },
  [`/admin/bills/${bill.id}`]: route => route.fulfill({ json: { bill: { ...bill, items: [{ name: "Spice", quantity: 2, unitPrice: 100, totalAmount: 200 }] } } }),
  "/admin/bills/download": (route, entry) => {
    const pdf = new URLSearchParams(entry.query).get("format") === "pdf";
    return route.fulfill({ contentType: pdf ? "application/pdf" : "application/zip",
      headers: { "Access-Control-Expose-Headers": "Content-Disposition, X-Invoices-Included, X-Invoices-Skipped",
        "Content-Disposition": `attachment; filename="${pdf ? combinedName : "bengol-invoices.zip"}"`, "X-Invoices-Included": pdf ? "26" : "27", "X-Invoices-Skipped": pdf ? "1" : "0" },
      body: pdf ? "%PDF-1.4 synthetic combined" : "PK synthetic zip" });
  },
  [`/api/invoice/download/${bill.orderId}`]: route => route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4 synthetic invoice" }),
};

for (const width of [390, 1440]) test(`Bills filters, details and all-page downloads fit ${width}px`, async ({ context, page }) => {
  await page.setViewportSize({ width, height: 1000 });
  if (width === 1440) await context.addInitScript(() => localStorage.setItem("bengol:theme", "dark"));
  const network = await installFixtures(context, { overrides });
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto("/admin/bills");
  const zipButton = page.getByRole("button", { name: "Download all as ZIP", exact: true });
  const combinedButton = page.getByRole("button", { name: "Download all as Combined PDF", exact: true });
  await expect(zipButton).toBeEnabled();
  await expect(combinedButton).toBeEnabled();
  await page.getByRole("button", { name: "Agent filter", exact: true }).click();
  await page.getByRole("option", { name: agents[0].name, exact: true }).click();
  await page.getByRole("button", { name: "Store filter", exact: true }).click();
  await page.getByRole("option", { name: stores[0].storeName, exact: true }).click();
  await page.getByRole("combobox", { name: "Period", exact: true }).selectOption("CUSTOM");
  await page.getByLabel("From", { exact: true }).fill("2026-11-01"); await page.getByLabel("To", { exact: true }).fill("2026-11-01");
  await expect(page.getByRole("button", { name: "Next", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByRole("button", { name: "BS/26-27/27", exact: true })).toBeVisible();
  const zip = page.waitForEvent("download"); await zipButton.click();
  expect((await zip).suggestedFilename()).toBe("bengol-invoices.zip");
  await expect(page.getByRole("status").filter({ hasText: "ZIP downloaded" })).toContainText("27 invoices");
  const combined = page.waitForEvent("download"); await combinedButton.click();
  expect((await combined).suggestedFilename()).toBe(combinedName);
  await expect(page.getByRole("status").filter({ hasText: "Combined PDF downloaded" })).toContainText("26 invoices. 1 skipped.");
  const downloads = network.requests.filter(r => r.path === "/admin/bills/download").map(entry => new URLSearchParams(entry.query));
  expect(downloads.map(query => query.get("format"))).toEqual(["zip", "pdf"]);
  for (const query of downloads) {
    expect(query.get("agentId")).toBe(agents[0].agentId); expect(query.get("consumerId")).toBe(stores[0].consumerId);
    expect(query.get("from")).toBe("2026-11-01"); expect(query.get("to")).toBe("2026-11-01"); expect(query.has("page")).toBe(false);
  }
  await page.getByRole("button", { name: "View bill BS/26-27/27", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Bill details", exact: true });
  await expect(dialog.getByText("Spice", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Quantity: 2 · Rate: ₹100", { exact: true })).toBeVisible();
  const pdf = page.waitForEvent("download"); await dialog.getByRole("button", { name: "Download invoice", exact: true }).click(); expect((await pdf).suggestedFilename()).toBe("BS-26-27-1.pdf");
  await dialog.getByRole("button", { name: "Close bill details", exact: true }).click();
  await page.screenshot({ path: `.admin-audit.local/bills-${width}.png`, animations: "disabled" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(network.requests.filter(r => r.method !== "GET")).toEqual([]); expect(network.unknown).toEqual([]); expect(errors).toEqual([]);
});

test("new Bills show saved GST-inclusive rates and order units beside the same amounts", async ({ context, page }) => {
  await installFixtures(context, { overrides: {
    ...overrides,
    [`/admin/bills/${bill.id}`]: route => route.fulfill({ json: { bill: {
      ...bill, showInclusiveRates: true, billAmount: 570, dueAmount: 520, adjustment: -2,
      items: [{ name: "Haldi (50g)", quantity: 4, uom: "chain", unitPrice: 136.19, inclusiveUnitPrice: 143, totalAmount: 572 }],
    } } }),
  } });
  await page.goto("/admin/bills");
  await page.getByRole("button", { name: `View bill ${bill.invoiceNumber}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Bill details", exact: true });
  await expect(dialog.getByText("4 chains · ₹143.00 per chain incl. GST", { exact: true })).toBeVisible();
  await expect(dialog.getByText("₹572", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Adjustment", { exact: true })).toBeVisible();
  await expect(dialog.getByText("-₹2.00", { exact: true })).toBeVisible();
  await expect(dialog.getByText("₹570", { exact: true })).toBeVisible();
  await expect(dialog.getByText("₹520", { exact: true })).toBeVisible();
});

test("Bills keeps the historical result set when only Agent Status changes", async ({ context, page }) => {
  const active = { value: "PICK-ACTIVE", label: "Active sample" };
  const deactivated = { value: "PICK-DEACTIVATED", label: "Deactivated sample" };
  const network = await installFixtures(context, { overrides: {
    ...overrides,
    "/admin/bills/options": (route, entry) => {
      const status = new URLSearchParams(entry.query).get("agentStatus");
      return route.fulfill({ json: { options: status === "DEACTIVATED" ? [deactivated] : [active] } });
    },
  } });
  await page.goto("/admin/bills");
  await expect(page.getByRole("button", { name: bill.invoiceNumber, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Agent filter" }).click();
  await expect(page.getByLabel("Agent Status")).toHaveValue("ACTIVE");
  await expect(page.getByRole("option", { name: active.label, exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: deactivated.label, exact: true })).toHaveCount(0);
  const reads = () => network.requests.filter(entry => entry.path === "/admin/bills");
  const before = reads().length;
  await page.getByLabel("Agent Status").selectOption("DEACTIVATED");
  await expect(page.getByRole("option", { name: deactivated.label, exact: true })).toBeVisible();
  expect(reads()).toHaveLength(before);
  await page.getByRole("option", { name: deactivated.label, exact: true }).click();
  await expect.poll(() => reads().some(entry => new URLSearchParams(entry.query).get("agentId") === deactivated.value)).toBe(true);
  expect(reads().every(entry => !new URLSearchParams(entry.query).has("agentStatus"))).toBe(true);
});

test("Bills selects across pages and sends only the checked invoices with the active filters", async ({ context, page }) => {
  const second = { ...bill, id: "123456789012345678901235", invoiceNumber: "SECOND-BILL" };
  const cancelled = { ...bill, id: "123456789012345678901236", invoiceNumber: "CANCELLED-BILL", status: "CANCELLED", downloadEligible: false };
  const delivered = { ...bill, id: "123456789012345678901237", invoiceNumber: "DELIVERED-BILL", status: "DELIVERED" };
  const network = await installFixtures(context, { overrides: {
    ...overrides,
    "/admin/bills": (route, entry) => {
      const params = new URLSearchParams(entry.query), page = Number(params.get("page") || 1);
      const excludes = params.get("excludeDelivered") === "true";
      const before = page === 2 ? [second] : [bill, cancelled, ...(excludes ? [] : [delivered])];
      return route.fulfill({ json: { bills: before, page, pages: 2, total: excludes ? 3 : 4, eligibleTotal: excludes ? 2 : 3,
        summary: { billAmount: 800, dueAmount: 0 } } });
    },
    "/admin/bills/selection": (route, entry) => {
      const params = new URLSearchParams(entry.query);
      expect(params.get("excludeDelivered")).toBe("true");
      expect(params.has("page")).toBe(false);
      return route.fulfill({ json: { invoiceIds: [bill.id, second.id] } });
    },
    "/admin/bills/download": route => route.fulfill({ contentType: "application/zip", headers: { "X-Invoices-Included": "1" }, body: "PK selected fixture" }),
  } });
  await page.goto("/admin/bills?balance=DUE");
  await expect(page.getByRole("checkbox", { name: "Select invoice CANCELLED-BILL" })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "Select invoice DELIVERED-BILL" })).toBeEnabled();
  const excludeDelivered = page.getByRole("checkbox", { name: "Exclude delivered orders" });
  await excludeDelivered.click();
  await expect(excludeDelivered).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Select invoice DELIVERED-BILL" })).toHaveCount(0);
  await page.getByRole("checkbox", { name: `Select invoice ${bill.invoiceNumber}` }).check();
  await expect(page.getByText("1 invoice selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select invoice SECOND-BILL" }).check();
  await expect(page.getByText("2 invoices selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Deselect all" }).click();
  await expect(page.getByText("0 invoices selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Select all filtered invoices" }).click();
  await expect(page.getByText("2 invoices selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  const first = page.getByRole("checkbox", { name: `Select invoice ${bill.invoiceNumber}` });
  await expect(first).toBeChecked();
  await first.uncheck();
  await expect(page.getByRole("button", { name: "Download all as ZIP" })).toHaveCount(0);
  const zip = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download selected as ZIP" }).click();
  await zip;
  const [request] = network.requests.filter(entry => entry.path === "/admin/bills/download");
  expect(request.method).toBe("POST");
  expect(JSON.parse(request.body)).toEqual({ invoiceIds: [second.id] });
  const query = new URLSearchParams(request.query);
  expect(query.get("balance")).toBe("DUE"); expect(query.get("excludeDelivered")).toBe("true"); expect(query.has("page")).toBe(false);
  await page.getByRole("combobox", { name: "Balance", exact: true }).selectOption("CLEAR");
  await expect(page.getByText("0 invoices selected", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download selected as ZIP" })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Balance", exact: true }).selectOption("DUE");
  await expect(page.getByRole("button", { name: "Download all as ZIP" })).toBeEnabled();
  await expect(page.getByText("0 invoices selected", { exact: true })).toBeVisible();
});

test("Bills failed list and ZIP download can be retried without losing filters", async ({ context, page }) => {
  let failed = true;
  await installFixtures(context, { overrides: { ...overrides, "/admin/bills": (route, entry) => failed ? route.fulfill({ status: 503, json: { message: "Synthetic bills outage" } }) : overrides["/admin/bills"](route, entry), "/admin/bills/download": route => route.fulfill({ status: 503, json: { message: "Synthetic ZIP outage" } }) } });
  await page.goto("/admin/bills?balance=DUE"); await expect(page.getByRole("alert")).toContainText("Synthetic bills outage");
  failed = false; await page.getByRole("button", { name: "Retry bills", exact: true }).click();
  const zipButton = page.getByRole("button", { name: "Download all as ZIP", exact: true });
  await expect(zipButton).toBeEnabled();
  await zipButton.click(); await expect(page.getByText("Synthetic ZIP outage", { exact: true })).toBeVisible();
  await expect(zipButton).toBeEnabled(); await expect(page).toHaveURL(/balance=DUE/);
});

for (const allowed of [false, true]) test(`employee Bills permission is ${allowed ? "enabled" : "disabled"} independently of Orders`, async ({ context, page }) => {
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: { ...overrides, "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], permissions: { canViewBills: allowed } } } }) } });
  await page.goto("/employee/bills");
  if (allowed) { await expect(page.getByRole("main").getByRole("heading", { name: "Bills", exact: true })).toBeVisible(); await expect(page.getByRole("cell", { name: /^Original Store Name/ })).toBeVisible(); }
  else { await expect(page.getByText("Access Restricted", { exact: true })).toBeVisible(); expect(network.requests.some(r => r.path.startsWith("/admin/bills"))).toBe(false); }
  expect(network.unknown).toEqual([]);
});

test("cash collector tabs scope reads and clear bulk selections while preserving verification actions", async ({ context, page }) => {
  const network = await installFixtures(context, { overrides: { "/admin/cash-payments": (route, entry) => {
    const role = new URLSearchParams(entry.query).get("collectorRole") || "ALL";
    const rows = role === "DELIVERY_PARTNER" ? [{ ...cash[1], collector: { id: "DP", name: "Test Driver", role: "DELIVERY_PARTNER" } }] : [cash[0]];
    return route.fulfill({ json: { data: rows, summary: { pending: { count: rows.length, amount: 50 }, late: {}, rejected: {}, approvedThisMonth: {} } } });
  } } });
  await page.goto("/admin/cash-verification");
  const checkbox = page.getByRole("checkbox").first(); await checkbox.check();
  await page.getByRole("tab", { name: "Delivery partners", exact: true }).click();
  await expect(page.getByText(/Collector: Delivery partner · Test Driver/)).toBeVisible();
  await expect(page.getByRole("checkbox").first()).not.toBeChecked();
  await page.getByRole("tab", { name: "Agents", exact: true }).click();
  await expect(page.getByText(/Collector: Delivery partner · Test Driver/)).toHaveCount(0);
  expect(network.requests.filter(r => r.path === "/admin/cash-payments").map(r => new URLSearchParams(r.query).get("collectorRole"))).toEqual([null, "DELIVERY_PARTNER", "AGENT"]);
  expect(network.requests.filter(r => r.method !== "GET")).toEqual([]);
});

for (const role of ["ADMIN", "EMPLOYEE"]) test(`${role} Orders uses existing permission-controlled delivery-code reveal`, async ({ context, page }) => {
  const endpoint = `/agent/store/${stores[0].consumerId}/delivery-code`;
  const network = await installFixtures(context, { role, overrides: { "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], permissions: { canGetAllOrders: true, canViewDeliveryCodes: true } } } }), [endpoint]: route => route.fulfill({ json: { deliveryCode: "654321" } }) } });
  await page.goto(role === "ADMIN" ? "/admin/order-management" : "/employee/order-management");
  await page.getByRole("button", { name: `Open order ${orders[0].orderId}`, exact: true }).click();
  await page.getByRole("button", { name: "Reveal delivery code", exact: true }).first().click();
  await expect(page.getByText("654321", { exact: true })).toBeVisible();
  expect(network.requests.filter(r => r.path === endpoint)).toHaveLength(1);
});
