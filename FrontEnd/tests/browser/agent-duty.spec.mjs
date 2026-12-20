import { expect, test } from "@playwright/test";
import { employees, installFixtures } from "./admin-fixtures.mjs";

const now = new Date().toISOString();
const location = { latitude: 22.57, longitude: 88.36, accuracy: 12, capturedAt: now };
const shift = { id: "test-shift", agentId: "DUTY-A", name: "Fixture field agent", open: true, startedAt: now, seconds: 0, lastLocation: location };
const response = canTrack => ({
  success: true, canTrack, intervalSeconds: 120, pages: 1, total: 1, agents: [{ id: shift.agentId, name: shift.name }],
  shifts: [{ ...shift, lastLocation: canTrack ? location : null }],
});

test("Admin can open the live map, inspect a route and export filtered attendance", async ({ context, page }) => {
  await installFixtures(context, { overrides: {
    "/admin/agent-duty": route => route.fulfill({ json: response(true) }),
    "/admin/agent-duty/test-shift/track": route => route.fulfill({ json: { points: [location], segments: [[0]], metres: 0 } }),
  } });
  await page.goto("/admin/agent-duty");
  await expect(page.getByRole("main").getByRole("heading", { name: "Attendance & Live Tracking" })).toBeVisible();
  await expect(page.getByRole("cell", { name: /Fixture field agent/ })).toBeVisible();
  await page.getByRole("button", { name: "Show live map" }).click();
  await expect(page.getByRole("region", { name: "Agent location map" })).toHaveCount(1);
  await page.getByRole("button", { name: "View track" }).click();
  await expect(page.getByRole("heading", { name: /Movement history/ })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export attendance" }).click();
  expect((await download).suggestedFilename()).toMatch(/^agent-attendance-.*\.csv$/);
});

test("Employee with the attendance grant only sees shift summaries", async ({ context, page }) => {
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions: { canViewAgentAttendance: true } } } }),
    "/admin/agent-duty": route => route.fulfill({ json: response(false) }),
  } });
  await page.goto("/employee/agent-duty");
  await expect(page.getByRole("cell", { name: /Fixture field agent/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show live map" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "View track" })).toHaveCount(0);
});

test("Attendance fits the workspace with inset content and responsive filters", async ({ context, page }) => {
  await installFixtures(context, { overrides: {
    "/admin/agent-duty": route => route.fulfill({ json: { ...response(true), shifts: [], total: 0 } }),
  } });
  await page.goto("/admin/agent-duty");
  await expect(page.getByText("No duty shifts match these filters.")).toBeVisible();
  const main = page.getByRole("main");
  const title = main.getByRole("heading", { name: "Attendance & Live Tracking" });
  const from = main.getByLabel("From", { exact: true });
  const to = main.getByLabel("To", { exact: true });
  const status = main.getByLabel("Shift status");

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    // Allow the shell's responsive sidebar transition to settle.
    await expect(async () => {
      const [workspace, heading, first, second, last] = await Promise.all(
        [main, title, from, to, status].map(locator => locator.boundingBox()),
      );
      expect(heading.x - workspace.x).toBeGreaterThanOrEqual(16);
      expect(heading.y - workspace.y).toBeGreaterThanOrEqual(16);
      expect(last.x + last.width).toBeLessThanOrEqual(workspace.x + workspace.width - 16);
      if (width > 390) expect(first.y).toBe(second.y);
      else expect(second.y).toBeGreaterThan(first.y + first.height);
    }).toPass({ timeout: 3000 });
  }
});

test("Attendance drops an open track after a roster or permission change", async ({ context, page }) => {
  let assigned = true;
  await installFixtures(context, { overrides: {
    "/admin/agent-duty": route => route.fulfill({ json: assigned ? response(true) : { ...response(true), shifts: [], agents: [], total: 0 } }),
    "/admin/agent-duty/test-shift/track": route => route.fulfill({ json: { points: [location], segments: [[0]], metres: 0 } }),
  } });
  await page.goto("/admin/agent-duty");
  await page.getByRole("button", { name: "View track" }).click();
  await expect(page.getByRole("heading", { name: /Movement history/ })).toBeVisible();
  assigned = false;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText("No duty shifts match these filters.")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Movement history/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Agent location map" })).toHaveCount(0);
});
