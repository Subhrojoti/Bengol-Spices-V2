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
