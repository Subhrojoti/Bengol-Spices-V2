import { expect, test } from "@playwright/test";
import { fixtureResponse, installFixtures } from "./admin-fixtures.mjs";

const today = "2026-10-26";
const dashboard = "/admin/dashboard-summary";
const warehouseId = "WH-0000000000000019";
const warehouseDashboard = `/api/warehouses/${warehouseId}/dashboard`;
const activity = {
  range: "last-30-days", unit: "day", from: "2026-10-25", through: today, today, buckets: [
    { from: "2026-10-25", through: "2026-10-25", orderValue: 0, recordedPayments: 0, orders: 0 },
    { from: today, through: today, current: true, partial: true, orderValue: 103425.25, recordedPayments: 50320.50, orders: 1 },
  ],
};
const monthly = {
  ...activity, range: "last-3-months", unit: "month", from: "2026-08-01", buckets: [
    { from: "2026-08-01", through: "2026-08-31", orderValue: 214045.44, recordedPayments: 114540.25, orders: 3 },
    { from: "2026-09-01", through: "2026-09-30", orderValue: 0, recordedPayments: 0, orders: 0 },
    { ...activity.buckets[1], from: "2026-10-01" },
  ],
};

test("office dashboard shows exact grouped bar data, MTD, date controls and an independently retryable chart", async ({ context, page }, testInfo) => {
  let customReads = 0;
  const network = await installFixtures(context, { overrides: {
    [dashboard]: async (route, { query }) => {
      const params = new URLSearchParams(query);
      const range = params.get("chartRange");
      if (range === "custom" && ++customReads === 1) return route.fulfill({ status: 503, json: {} });
      if (range === "custom") return route.fulfill({ json: { success: true, activity: {
        ...activity, range, from: params.get("from"), through: params.get("to"),
        buckets: [{ from: params.get("from"), through: params.get("to"), orderValue: 0, recordedPayments: 0, orders: 0 }],
      } } });
      if (range) return route.fulfill({ json: { success: true, activity: monthly } });
      const response = fixtureResponse(dashboard);
      response.data.charts.activity = activity;
      response.data.insights.stateSales = [{ _id: "ANDAMAN AND NICOBAR ISLANDS", sales: 8900 }, { _id: null, sales: 0 }];
      return route.fulfill({ json: response });
    },
  } });
  await page.goto("/admin/dashboard");
  const chart = page.getByRole("region", { name: "Order Value & Recorded Payments" });
  const range = chart.getByLabel("Chart date range");
  await expect(range.locator("option")).toHaveText(["Last 7 days", "Last 30 days", "This month", "Last 3 months", "Last 6 months", "This year", "Custom date range"]);
  await expect(range).toHaveValue("last-30-days");
  await range.selectOption("last-3-months");
  await expect(chart.getByText("MTD · Month-to-date")).toBeVisible();
  await expect(chart.locator(".recharts-bar")).toHaveCount(2);
  await expect(chart.locator(".recharts-area")).toHaveCount(0);
  const [blue, orange] = await Promise.all(["#2a78d6", "#eb6834"].map(color =>
    chart.locator(`.recharts-bar-rectangle path[fill="${color}"]`).first().boundingBox()));
  expect(Math.abs(orange.x - blue.x - blue.width)).toBeLessThan(5);
  await chart.locator(".recharts-bar-rectangle path").first().hover();
  await expect(chart.locator(".recharts-tooltip-wrapper").getByText("₹2,14,045.44")).toBeVisible();
  await page.mouse.move(10, 10);
  await chart.getByText("View exact values").click();
  await expect(chart.getByRole("row", { name: /1 Sept? 2026.*30 Sept? 2026/ })).toContainText("₹0");
  await expect(chart.getByRole("row", { name: /Month-to-date/ })).toContainText("₹50,320.50");
  await chart.screenshot({ path: testInfo.outputPath("desktop-dashboard-chart.png") });
  const chartType = chart.getByRole("combobox", { name: "Chart type", exact: true });
  const values = await chart.getByRole("table").innerText();
  const activityReads = () => network.requests.filter(request => request.path === dashboard).length;
  const readsBeforeSwitch = activityReads();
  await expect(chartType).toHaveValue("bar");
  await chartType.selectOption("line");
  await expect(chart.locator(".recharts-line-curve")).toHaveCount(2);
  await expect(chart.locator(".recharts-line-curve").first()).toHaveAttribute("d", /^M[^CQS]+L[^CQS]+$/i);
  expect(await chart.getByRole("table").innerText()).toBe(values);
  await expect(range).toHaveValue("last-3-months");
  await chartType.selectOption("bar");
  await expect(chart.locator(".recharts-bar")).toHaveCount(2);
  expect(activityReads()).toBe(readsBeforeSwitch);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { localStorage.setItem("bengol:theme", "dark"); });
  await page.reload();
  await expect(range).toHaveValue("last-30-days");
  await range.selectOption("last-3-months");
  await expect(chart.getByText("MTD · Month-to-date")).toBeVisible();
  const bounds = await chart.boundingBox();
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await chart.screenshot({ path: testInfo.outputPath("mobile-dashboard-chart.png") });
  await chartType.selectOption("line");
  await range.selectOption("custom");
  await chart.getByLabel("From date").fill("2026-10-20");
  await chart.getByLabel("To date").fill("2026-10-20");
  await chart.getByRole("button", { name: "Apply dates" }).click();
  await expect(chart.getByRole("alert")).toContainText("Could not load chart data");
  await chart.getByRole("button", { name: "Retry chart" }).click();
  await expect(chart.getByText("No eligible orders in this date range.")).toBeVisible();
  await expect(chartType).toHaveValue("line");
  await expect(page.getByText("Verified Collections", { exact: true })).toBeVisible();
  expect(network.requests.filter(request => request.query.includes("chartRange=custom")).map(request => request.query))
    .toEqual(Array(2).fill("?chartRange=custom&from=2026-10-20&to=2026-10-20"));
});

test("warehouse dashboard sends chart filters to the authorised warehouse route", async ({ context, page }) => {
  const network = await installFixtures(context, { overrides: {
    [`/api/warehouses/${warehouseId}`]: route => route.fulfill({ json: {
      success: true, admin: true, warehouse: { warehouseId, name: "North warehouse", status: "ACTIVE" }, permissions: {},
    } }),
    [warehouseDashboard]: (route, { query }) => route.fulfill({ json: query ? { success: true, activity: monthly }
      : { success: true, staff: { agents: 2, deliveryPartners: 1, employees: 1 }, stores: 3, orders: [],
        sales: { orderValue: 70, collected: 20, outstanding: 50, awaitingVerification: 5 }, returns: 0, lowStock: 0, activity } }),
  } });
  await page.goto(`/admin/warehouses/${warehouseId}/dashboard`);
  await expect(page.getByRole("heading", { name: "North warehouse" })).toBeVisible();
  await page.getByRole("combobox", { name: "Chart type", exact: true }).selectOption("line");
  await page.getByLabel("Chart date range").selectOption("last-3-months");
  await expect(page.getByText("MTD · Month-to-date")).toBeVisible();
  await expect(page.locator(".recharts-line-curve")).toHaveCount(2);
  expect(network.requests.some(request => request.path === warehouseDashboard && request.query === "?chartRange=last-3-months")).toBeTruthy();
  expect(network.requests.some(request => request.path.startsWith(dashboard))).toBeFalsy();
});
