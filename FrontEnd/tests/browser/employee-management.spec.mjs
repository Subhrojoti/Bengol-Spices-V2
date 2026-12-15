import { test, expect } from "@playwright/test";
import { employees, installFixtures } from "./admin-fixtures.mjs";

test("Admin resets an employee password after validation and confirmation", async ({ context, page }) => {
  let resets = 0;
  const replacement = "Replacement1!";
  const employee = employees[0];
  await installFixtures(context, { overrides: {
    [`/employee/${employee.employeeId}/reset-password`]: async (route, entry) => {
      resets++;
      expect(entry.method).toBe("POST");
      expect(JSON.parse(entry.body)).toEqual({ newPassword: replacement, confirmPassword: replacement });
      await route.fulfill({ json: { success: true } });
    },
  } });
  await page.goto("/admin/employees");
  await page.getByRole("tab", { name: "All Employees", exact: true }).click();
  await page.getByRole("button", { name: `Reset password for ${employee.name}` }).click();
  const dialog = page.getByRole("dialog", { name: "Reset employee password" });
  await dialog.getByLabel("New password", { exact: true }).fill(replacement);
  await dialog.getByLabel("Confirm new password").fill("Different1!");
  await dialog.getByRole("button", { name: "Reset password", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Passwords do not match.");
  expect(resets).toBe(0);
  await dialog.getByLabel("Confirm new password").fill(replacement);
  await dialog.getByRole("button", { name: "Reset password", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(resets).toBe(1);
});

test("Admin filters deactivated employees and reactivates them from the directory", async ({ context, page }) => {
  const active = { ...employees[0], status: "ACTIVE" };
  const inactive = { ...active, _id: "inactive-staff", employeeId: "EMP-ARCHIVED", name: "Deactivated Staff", status: "INACTIVE" };
  await installFixtures(context, { overrides: {
    "/employee/all": (route, entry) => {
      expect(new URLSearchParams(entry.query).get("status")).toBe("ALL");
      return route.fulfill({ json: { success: true, employees: [active, inactive] } });
    },
    "/employee/EMP-ARCHIVED/reactivate": route => route.fulfill({ json: { success: true, status: "ACTIVE" } }),
  } });
  await page.goto("/admin/employees");
  await page.getByRole("tab", { name: "All Employees", exact: true }).click();
  const filter = page.getByRole("combobox", { name: "Employee status" });
  await filter.selectOption("ACTIVE");
  await expect(page.getByText(inactive.name, { exact: true })).toHaveCount(0);
  await filter.selectOption("INACTIVE");
  await expect(page.getByText(active.name, { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: `Reactivate ${inactive.name}`, exact: true }).click();
  await page.getByRole("dialog", { name: "Reactivate this employee?" }).getByRole("button", { name: "Reactivate", exact: true }).click();
  await expect(page.getByText(inactive.name, { exact: true })).toHaveCount(0);
  await filter.selectOption("ACTIVE");
  await expect(page.getByText(inactive.name, { exact: true })).toBeVisible();
});
