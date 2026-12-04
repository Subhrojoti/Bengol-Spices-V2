import { test, expect } from "@playwright/test";
import { employees, installFixtures } from "./admin-fixtures.mjs";

const path = "/admin/order-workspace";
const batch = `${path}/bulk-confirmation/batch-01`;
const orders = Array.from({ length: 25 }, (_, index) => ({ _id: `row-${index + 1}`, orderId: `PLACED-${index + 1}`, status: "PLACED",
  storeName: "Test Store", consumerId: "STORE-1", agentName: "Agent", agentId: "AGENT", totalAmount: 100, dueAmount: 100 }));

const list = (route, request) => {
  const q = new URLSearchParams(request.query);
  const page = Number(q.get("page") || 1), pageSize = Number(q.get("pageSize") || 25);
  const rows = q.get("status") === "ASSIGNED" ? [{ ...orders[0], orderId: "ASSIGNED-1", status: "ASSIGNED" }] : orders;
  return route.fulfill({ json: { success: true, orders: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, pageSize, page,
    pages: Math.ceil(rows.length / pageSize), counts: { PLACED: 25, ASSIGNED: 1 } } });
};

test("selects all filtered orders across pages, confirms exclusions and resumes after an interrupted request", async ({ context, page }) => {
  let interrupted = false, finished = false;
  const preview = { batchId: "batch-01", count: 22, totalAmount: 2200, processed: 0, confirmed: 0, skipped: 0, failed: 0, complete: false };
  const final = { ...preview, processed: 22, confirmed: 21, skipped: 1, complete: true };
  const network = await installFixtures(context, { overrides: {
    [path]: list,
    [`${path}/bulk-confirmation/preview`]: route => route.fulfill({ json: preview }),
    [`${batch}/advance`]: (route, request) => {
      if (JSON.parse(request.body).offset === 0) return route.fulfill({ json: { ...preview, processed: 1, confirmed: 1 } });
      if (!interrupted) { interrupted = true; return route.fulfill({ status: 503, json: { message: "Temporary connection issue" } }); }
      finished = true;
      return route.fulfill({ json: final });
    },
    [batch]: route => route.fulfill({ json: finished
      ? { ...final, results: [{ orderId: "PLACED-5", outcome: "SKIPPED", reason: "Order changed after review" }], pages: 1 }
      : { ...preview, processed: 1, confirmed: 1, results: [], pages: 1 } }),
  } });
  await page.goto("/admin/order-management?status=PLACED&size=10");
  const controls = page.getByRole("region", { name: "Bulk order confirmation" });
  const action = controls.getByRole("button", { name: "Confirm selected orders" });
  await expect(action).toBeDisabled();
  await controls.getByRole("button", { name: "Select all filtered orders" }).click();
  await page.getByRole("checkbox", { name: "Select order PLACED-1", exact: true }).uncheck();
  await page.getByRole("button", { name: "Next page" }).click();
  await page.getByRole("checkbox", { name: "Select order PLACED-11", exact: true }).uncheck();
  await page.getByRole("button", { name: "Next page" }).click();
  await page.getByRole("checkbox", { name: "Select order PLACED-21", exact: true }).uncheck();
  await expect(controls.getByText("22 selected")).toBeVisible();
  await action.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("22 selected orders")).toBeVisible();
  await expect(dialog.getByText(/2,200/)).toBeVisible();
  expect(network.requests.some(request => request.path === `${batch}/advance`)).toBe(false);
  await dialog.getByRole("button", { name: "Confirm orders" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Temporary connection issue");
  await expect(dialog.getByText("Processed 1 of 22")).toBeVisible();
  await page.reload();
  await controls.getByRole("button", { name: "Resume saved batch" }).click();
  await expect(dialog.getByText("Processed 1 of 22")).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm orders" }).click();
  await expect(page.getByRole("dialog", { name: "Order confirmation results" }).getByText("21 confirmed · 1 skipped · 0 failed")).toBeVisible();
  await expect(page.getByText("Order changed after review")).toBeVisible();
  const request = network.requests.find(item => item.path.endsWith("bulk-confirmation/preview"));
  const reviewed = JSON.parse(request.body);
  expect(reviewed).toMatchObject({ allFiltered: true, filters: { status: "PLACED" }, excludedOrderIds: ["PLACED-1", "PLACED-11", "PLACED-21"] });
  expect(reviewed.filters).not.toHaveProperty("page");
  expect(network.requests.filter(item => item.path.endsWith("/advance")).map(item => JSON.parse(item.body).offset)).toEqual([0, 1, 1]);
  await page.getByRole("button", { name: "Close results" }).click();
  await expect(action).toBeDisabled();
});

test("changing filters clears the selection and non-placed orders cannot be selected", async ({ context, page }) => {
  await installFixtures(context, { overrides: { [path]: list } });
  await page.goto("/admin/order-management?status=PLACED");
  const selectAll = page.getByRole("button", { name: "Select all filtered orders" });
  await selectAll.click();
  await expect(page.getByText("25 selected")).toBeVisible();
  const status = page.getByRole("combobox", { name: "Order status" });
  await status.selectOption("ASSIGNED");
  await expect(page.getByRole("button", { name: "Open order ASSIGNED-1" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /Select order/ })).toHaveCount(0);
  await expect(selectAll).toBeDisabled();
  await status.selectOption("PLACED");
  await expect(selectAll).toBeEnabled();
  await expect(page.getByRole("checkbox", { name: "Select order PLACED-1", exact: true })).not.toBeChecked();
});

test("order-view permission alone does not provide bulk confirmation controls", async ({ context, page }) => {
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    [path]: list,
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions: { canGetAllOrders: true } } } }),
  } });
  await page.goto("/employee/order-management");
  await expect(page.getByRole("button", { name: "Open order PLACED-1", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Bulk order confirmation" })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Select order PLACED-1", exact: true })).toHaveCount(0);
});
