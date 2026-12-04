import { expect, test } from "@playwright/test";
import { employees, installFixtures } from "./admin-fixtures.mjs";

const path = "/admin/stores";
const original = {
  consumerId: "STORE-01", storeName: "Central Grocery", ownerName: "Test Owner", phone: "9000000000",
  storeType: "RETAILER", status: "ACTIVE", registeredBy: "A", creatorName: "Original Agent",
  currentAgentId: "B", assignedAgentName: "Current Agent", detailsVersion: 0, ownershipVersion: 1,
  address: { street: "High Street", state: "WEST BENGAL", city: "Kolkata", pincode: "700001" }, pendingRequest: true,
};
const directory = (route, store = original) => route.fulfill({ json: { success: true, stores: [store], total: 1, page: 1, pages: 1 } });
const agents = route => route.fulfill({ json: { success: true, agents: [
  { agentId: "A", name: "Original Agent", eligible: true }, { agentId: "B", name: "Current Agent", eligible: true },
  { agentId: "C", name: "Destination Agent", eligible: true },
] } });

test("Admin filters store attribution, edits type with confirmation and previews a filtered transfer", async ({ context, page }) => {
  let store = original;
  let changed = false;
  const network = await installFixtures(context, { overrides: {
    [path]: route => directory(route, store),
    [`${path}/options`]: agents,
    [`${path}/STORE-01`]: (route, request) => {
      expect(request.method).toBe("PATCH");
      expect(JSON.parse(request.body)).toEqual({ changes: { storeType: "WHOLESALER" }, expectedDetailsVersion: 0, expectedOwnershipVersion: 1 });
      store = { ...store, storeType: "WHOLESALER", detailsVersion: 1 };
      return route.fulfill({ json: { success: true, detailsVersion: 1 } });
    },
    "/admin/store-transfers/preview": (route, request) => {
      const body = JSON.parse(request.body);
      expect([body.all, body.filters.creator, body.filters.manager, body.filters.pending, body.destinationAgentId]).toEqual([true, "A", "B", "YES", "C"]);
      return route.fulfill({ json: { success: true, count: 1, stores: [store], destination: { name: "Destination Agent" }, confirmationToken: "signed-preview" } });
    },
    "/admin/store-transfers": (route, request) => {
      expect(JSON.parse(request.body).confirmationToken).toBe("signed-preview");
      changed = true;
      return route.fulfill({ json: { success: true, count: 1 } });
    },
  } });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/stores");
  await expect(page.getByRole("heading", { name: original.storeName })).toBeVisible();
  await page.getByLabel("Registering Agent").selectOption("A");
  await page.getByLabel("Assigned Agent").selectOption("B");
  await page.getByRole("combobox", { name: "Pending requests", exact: true }).selectOption("YES");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect.poll(() => network.requests.filter(request => request.path === path).at(-1)?.query).toContain("manager=B");
  await page.getByRole("button", { name: "Edit store", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Store type").selectOption("WHOLESALER");
  await expect(dialog.getByRole("button", { name: "Save store details" })).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Save store details" }).click();
  await expect(page.getByText(/STORE-01 · Wholesaler/)).toBeVisible();
  await page.getByRole("button", { name: "Transfer matching stores" }).click();
  await dialog.getByLabel("Destination Agent").selectOption("C");
  await dialog.getByRole("button", { name: "Review transfer" }).click();
  await expect(dialog.getByText("Transfer 1 store to Destination Agent")).toBeVisible();
  expect(changed).toBe(false);
  await dialog.getByRole("button", { name: "Confirm transfer" }).click();
  await expect(dialog).toHaveCount(0);
  expect(changed).toBe(true);
  expect(network.unknown).toEqual([]);
});

test("review-only employee can handle requests without loading the store directory", async ({ context, page }) => {
  const request = { _id: "STORE-REQ", consumerId: original.consumerId, agentId: "A", status: "PENDING", approvalStale: true,
    before: { storeName: original.storeName }, proposed: { storeName: "Agent proposed name" } };
  let rejected = false;
  const network = await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions: { canReviewStoreChanges: true } } } }),
    "/agent/store/change-requests": (route, entry) => {
      const status = new URLSearchParams(entry.query).get("status");
      const requests = rejected ? (status === "REJECTED" ? [{ ...request, status: "REJECTED", reason: "Office corrected it", approvalStale: false }] : []) : [request];
      return route.fulfill({ json: { success: true, requests, page: 1, pages: 1, total: requests.length } });
    },
    "/agent/store/change-requests/STORE-REQ": (route, entry) => {
      expect(JSON.parse(entry.body)).toEqual({ decision: "REJECTED", reason: "Office corrected it" });
      rejected = true;
      return route.fulfill({ json: { success: true, request: { ...request, status: "REJECTED" } } });
    },
  } });
  await page.goto("/employee/stores");
  await expect(page.getByRole("heading", { name: "Store change requests" })).toBeVisible();
  await expect(page.getByText("Agent proposed name")).toBeVisible();
  await page.getByLabel("Review reason for STORE-01").fill("Office corrected it");
  await expect(page.getByRole("button", { name: "Approve changes" })).toBeDisabled();
  await page.getByRole("button", { name: "Reject request" }).click();
  await expect(page.getByText("No requests in this view.")).toBeVisible();
  await page.getByLabel("Request status").selectOption("REJECTED");
  await expect.poll(() => network.requests.filter(request => request.path === "/agent/store/change-requests").at(-1)?.query).toContain("status=REJECTED");
  await expect(page.getByText("Office corrected it")).toBeVisible();
  expect(network.requests.some(request => request.path.startsWith(path))).toBe(false);
});

test("directory-only employee sees store information without mutation controls", async ({ context, page }) => {
  await installFixtures(context, { role: "EMPLOYEE", overrides: {
    "/employee/profile": route => route.fulfill({ json: { employee: { ...employees[0], status: "ACTIVE", permissions: { canViewStores: true } } } }),
    [path]: route => directory(route),
    [`${path}/options`]: agents,
  } });
  await page.goto("/employee/stores");
  await expect(page.getByText("Original Agent (A)", { exact: true })).toBeVisible();
  await expect(page.getByText("Current Agent (B)", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /edit store|transfer store|pending request/i })).toHaveCount(0);
});
