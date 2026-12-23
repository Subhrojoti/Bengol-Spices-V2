import { test, expect } from "@playwright/test";
import { cash, fixtureResponse, installFixtures } from "./admin-fixtures.mjs";

const team = { warehouseId: "TM-0000000000000111", name: "North team" };
for (const [section, resource, main] of [
  ["product-sales", "product-sales", "/admin/analytics/product-sales"],
  ["cash-verification", "cash-payments", "/admin/cash-payments"],
]) {
  test(`${section} retains team on reload and never substitutes Main when access changes`, async ({ page, context }) => {
    const report = `/api/warehouses/${team.warehouseId}/${resource}`;
    let allowed = true;
    const { requests } = await installFixtures(context, { overrides: {
      "/api/warehouses/teams": route => route.fulfill({ json: { warehouses: allowed ? [team] : [] } }),
      [report]: route => route.fulfill({ json: fixtureResponse(main) }),
    } });
    await page.goto("/admin/" + section);
    const picker = page.getByRole("combobox", { name: "Sales workspace" });
    await picker.selectOption(team.warehouseId);
    await expect.poll(() => requests.some(r => r.path === report)).toBe(true);
    requests.length = 0;
    await page.reload();
    await expect(picker).toHaveValue(team.warehouseId);
    await expect.poll(() => requests.some(r => r.path === report)).toBe(true);
    expect(requests.some(r => r.path === main)).toBe(false);
    allowed = false;
    requests.length = 0;
    await page.reload();
    await expect(page.getByText("Selected team is unavailable.")).toBeVisible();
    expect(requests.some(r => [main, report].includes(r.path))).toBe(false);
    await page.getByRole("button", { name: "Return to Main Operations" }).click();
    await expect.poll(() => requests.some(r => r.path === main)).toBe(true);
  });
}

test("cash filters request the selected agent and clear old selections when dates change", async ({ context, page }) => {
  const main = "/admin/cash-payments";
  const { requests } = await installFixtures(context, { overrides: {
    [main]: route => route.fulfill({ json: { ...fixtureResponse(main), data: cash.slice(0, 2) } }),
  } });
  await page.goto("/admin/cash-verification");
  await page.getByRole("combobox", { name: "Agent", exact: true }).selectOption(cash[0].agentId);
  await expect.poll(() => requests.some(r => r.path === main && r.query.includes("agentId=" + cash[0].agentId))).toBe(true);
  await page.locator("tbody input[type=checkbox]").first().check();
  await expect(page.getByRole("button", { name: "Approve selected" })).toBeVisible();
  await page.getByLabel("Collected from").fill("2026-10-01");
  await expect(page.getByText("Approved in selected collections")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve selected" })).toHaveCount(0);
});

test("cash hides old totals and approval controls for a reversed range and recovers when corrected", async ({ page, context }) => {
  const { requests } = await installFixtures(context);
  await page.goto("/admin/cash-verification");
  const pending = page.getByText("Waiting to be verified", { exact: true });
  await expect(pending).toBeVisible();
  await page.getByLabel("Collected from").fill("2026-10-11");
  await page.getByLabel("Collected to").fill("2026-10-01");
  await expect(page.getByText("The start date must be on or before the end date.")).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(page.locator("main tbody tr")).toHaveCount(0);
  await page.getByLabel("Collected to").fill("2026-10-30");
  await expect(pending).toBeVisible();
  expect(requests.some(r => r.path === "/admin/cash-payments" && r.query.includes("to=2026-10-01"))).toBe(false);
});

test("a cash decision changed by a live refresh requires reviewing the remaining batch", async ({ context, page }) => {
  const main = "/admin/cash-payments";
  let receipts = cash.slice(0, 2);
  const { requests } = await installFixtures(context, { overrides: {
    [main]: route => route.fulfill({ json: { ...fixtureResponse(main), data: receipts } }),
  } });
  await page.goto("/admin/cash-verification");
  await page.locator("main thead input[type=checkbox]").check();
  await page.getByRole("button", { name: "Approve selected" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Approve 2 payments");
  receipts = [cash[1]];
  await page.evaluate(() => window.dispatchEvent(new Event("live:cash-verification")));
  await expect(dialog).toContainText("Approve 1 payment");
  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText(/Payments changed or are refreshing/)).toBeVisible();
  expect(requests.filter(request => request.method !== "GET")).toHaveLength(0);
});

test("product sales hides earlier figures and disables export while its date range is incomplete", async ({ page, context }) => {
  await installFixtures(context);
  await page.goto("/admin/product-sales");
  const value = page.getByText("Collected sales", { exact: true }).first();
  await expect(value).toBeVisible();
  await page.getByLabel("From date", { exact: true }).fill("");
  await expect(page.getByText("Choose both dates to view sales.")).toBeVisible();
  await expect(value).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  await page.getByRole("radio", { name: "This month" }).click();
  await expect(value).toBeVisible();
});
