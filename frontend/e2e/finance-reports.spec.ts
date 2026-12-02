import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { login, setTheme, watch } from "./helpers";

const axe = (page: import("@playwright/test").Page) => new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
const nav = (page: import("@playwright/test").Page, name: string) => page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name }).click();

test.describe("finance and reports", () => {
  test("refund from a payment appears on the Refunds screen, then the day is closed", async ({ page }) => {
    const d = watch(page);
    await login(page, "/payments");
    await expect(page.getByRole("table", { name: "Payments" })).toBeVisible();
    await page.getByRole("button", { name: "View payment pay-1" }).click();
    const form = page.getByRole("form", { name: "Request refund" });
    await form.getByLabel(/Refund amount/).fill("0.5");
    await form.getByRole("button", { name: "Request refund" }).click();
    await expect(form.getByText("Enter a reason of at least 3 characters")).toBeVisible();
    await form.getByLabel(/Reason/).fill("Customer left early");
    await form.getByRole("button", { name: "Request refund" }).click();
    await expect(page.getByText("Refund requested")).toBeVisible();

    await page.keyboard.press("Escape");
    await nav(page, "Refunds");
    await expect(page.getByRole("heading", { level: 1, name: "Refunds" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Refunds" }).getByText("Customer left early")).toBeVisible();
    await expect(page.getByText(/still processing/)).toBeVisible();

    await nav(page, "Daily Closing");
    await page.getByLabel(/Counted cash/).fill("1");
    await expect(page.getByText(/Difference/).first()).toBeVisible();
    await page.getByRole("button", { name: "Close day" }).click();
    await expect(page.getByText(/A reason is required/)).toBeVisible();
    await page.getByLabel(/Reason/).fill("Float adjustment");
    await page.getByRole("button", { name: "Close day" }).click();
    await expect(page.getByText(/Difference from expected/)).toBeVisible();

    await nav(page, "Audit Log");
    await expect(page.getByRole("table", { name: "Audit log" }).getByText("close").first()).toBeVisible();
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("expenses can be recorded and reversed", async ({ page }) => {
    await login(page, "/expenses");
    await page.getByRole("button", { name: /Record expense/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Save expense" }).click();
    await expect(dialog.getByText("Enter a description")).toBeVisible();
    await dialog.getByLabel(/Description/).fill("Water cans");
    await dialog.getByLabel(/Category/).click();
    await page.getByRole("option", { name: "Supplies" }).click();
    await dialog.getByLabel(/Amount/).fill("350.75");
    await dialog.getByRole("button", { name: "Save expense" }).click();
    const table = page.getByRole("table", { name: "Expenses" });
    await expect(table.getByText("Water cans")).toBeVisible();
    await expect(table.getByText("₹350.75")).toBeVisible();
    await page.getByRole("button", { name: "Reverse expense Water cans" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reverse expense" }).click();
    await expect(table.getByRole("row", { name: /Water cans/ }).getByText("Reversed")).toBeVisible();
  });

  test("report renders data and export runs to a ready download", async ({ page }) => {
    const d = watch(page);
    await login(page, "/reports");
    await expect(page.getByText("Total revenue")).toBeVisible();
    await expect(page.getByRole("table", { name: "Revenue data" })).toBeVisible();
    await page.getByRole("button", { name: "Occupancy", exact: true }).click();
    await expect(page.getByRole("table", { name: "Occupancy data" })).toBeVisible();
    await page.getByRole("button", { name: /Start export/ }).click();
    await expect(page.getByRole("link", { name: "Download file" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: "Download file" })).toHaveAttribute("href", /^\/api\/v1\/venues\//);
    expect(d.consoleErrors).toEqual([]);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`screens have no axe violations and render charts (${theme})`, async ({ page }) => {
      await login(page, "/reports");
      await setTheme(page, theme);
      await expect(page.getByRole("img", { name: /Revenue: amounts/ })).toBeVisible();
      await page.screenshot({ path: `e2e/screenshots/reports-${theme}.png`, fullPage: true });
      expect((await axe(page)).violations, "reports").toEqual([]);
      for (const name of ["Payments", "Refunds", "Expenses", "Daily Closing", "Audit Log"]) {
        await nav(page, name);
        await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
        await expect(page.locator('[data-state="loading"], [aria-busy="true"]')).toHaveCount(0, { timeout: 10_000 }).catch(() => undefined);
        expect((await axe(page)).violations, name).toEqual([]);
      }
    });
  }

  test("layouts hold at tablet and mobile widths", async ({ page }) => {
    await login(page, "/payments");
    for (const [w, h] of [[820, 1180], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto("/payments");
      await expect(page.getByRole("heading", { level: 1, name: "Payments" })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `e2e/screenshots/payments-${w}.png` });
    }
  });
});
