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
    await form.getByLabel(/Refund amount/).fill("0");
    await form.getByRole("button", { name: "Request refund" }).click();
    await expect(form.getByText(/Enter an amount greater than zero/)).toBeVisible();
    await form.getByLabel(/Refund amount/).fill("0.5");
    await expect(form.getByLabel("Reason (optional)")).toBeVisible();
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
    await page.getByLabel(/Reason/).fill("x".repeat(501));
    await page.getByRole("button", { name: "Close day" }).click();
    await expect(page.getByText(/Keep the reason under 500 characters/)).toBeVisible();
    await page.getByLabel(/Reason/).fill("Float adjustment");
    await page.getByRole("button", { name: "Close day" }).click();
    await expect(page.getByText(/Difference from expected/)).toBeVisible();

    await nav(page, "Audit Log");
    const audit = page.getByRole("table", { name: "Audit log" });
    await expect(audit.getByRole("row").filter({ hasText: "Float adjustment" })).toContainText("close");
    await expect(audit.getByRole("row").filter({ hasText: "Customer left early" })).toContainText("refund");
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("expenses can be recorded and reversed", async ({ page }) => {
    await login(page, "/expenses");
    await page.getByRole("button", { name: /Record expense/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Save expense" }).click();
    await expect(dialog.getByText(/Enter an amount greater than zero/)).toBeVisible();
    await dialog.getByLabel(/Category/).click();
    await page.getByRole("option", { name: "Rent" }).click();
    await dialog.getByLabel(/Amount/).fill("350.75");
    await dialog.getByLabel(/Receipt reference/).fill("RCPT-77");
    await dialog.getByRole("button", { name: "Save expense" }).click();
    const table = page.getByRole("table", { name: "Expenses" });
    await expect(table.getByText("RCPT-77")).toBeVisible();
    await expect(table.getByText("₹350.75")).toBeVisible();
    await page.getByRole("button", { name: "Reverse expense rent" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reverse expense" }).click();
    await expect(table.getByRole("row", { name: /RCPT-77/ }).getByText("Reversed")).toBeVisible();
  });

  test("report renders data and export runs to a ready download", async ({ page }) => {
    const d = watch(page);
    await login(page, "/reports");
    await expect(page.getByText("Total revenue")).toBeVisible();
    await expect(page.getByRole("table", { name: "Revenue data" })).toBeVisible();
    await page.getByRole("button", { name: "Occupancy", exact: true }).click();
    await expect(page.getByRole("table", { name: "Occupancy data" })).toBeVisible();
    await page.getByRole("button", { name: /Start export/ }).click();
    const download = page.getByRole("button", { name: "Download file" });
    await expect(download).toBeVisible({ timeout: 15_000 });
    const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
    expect(file.suggestedFilename()).toMatch(/\.csv$/);
    expect(d.consoleErrors).toEqual([]);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`screens have no axe violations and render charts (${theme})`, async ({ page }) => {
      await login(page, "/reports");
      await setTheme(page, theme);
      await expect(page.getByRole("img", { name: /Revenue: amounts/ })).toBeVisible();
      await page.screenshot({ path: `e2e/screenshots/reports-${theme}.png`, fullPage: true });
      expect((await axe(page)).violations, "reports").toEqual([]);
      for (const name of ["Payments", "Refunds", "Invoices", "Dues", "Expenses", "Daily Closing", "Audit Log"]) {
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

  test("invoices, receipts and dues are read from the issued documents", async ({ page }) => {
    const d = watch(page);
    await login(page, "/invoices");
    const table = page.getByRole("table", { name: "Invoices and receipts" });
    await expect(table).toBeVisible();
    await expect(table.getByText(/INV-2025-/).first()).toBeVisible();
    await page.getByRole("button", { name: /^View INV-2025-000001/ }).click();
    const doc = page.getByRole("article", { name: /Invoice INV-2025-000001/ });
    await expect(doc.getByText("Printable text")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto("/payments?detail=pay-1");
    await page.getByRole("button", { name: "View receipt" }).click();
    await expect(page.getByRole("article", { name: /Receipt RCT-2025-/ })).toBeVisible();

    await page.goto("/dues");
    await expect(page.getByRole("list", { name: "Outstanding dues" })).toBeVisible();
    await expect(page.getByText(/ due/).first()).toBeVisible();
    await page.getByRole("link", { name: /^Booking BK-1/ }).click();
    await expect(page.getByRole("heading", { name: "Invoice and dues" })).toBeVisible();
    await expect(page.getByText("This booking has an unpaid balance.")).toBeVisible();
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("invoice settings save and report runs open", async ({ page }) => {
    const d = watch(page);
    await login(page, "/settings");
    const section = page.getByRole("region", { name: "Invoice settings" });
    await expect(section.getByTestId("accountant-notice")).toContainText("Verify with your accountant");
    await expect(section.getByLabel("Tax rate (%)")).toHaveValue("");
    await section.getByLabel("Tax rate (%)").fill("120");
    await section.getByRole("button", { name: "Save invoice settings" }).click();
    await expect(section.getByText(/Enter a percentage from 0 to 100/)).toBeVisible();
    await section.getByLabel("Tax rate (%)").fill("12.5");
    await section.getByRole("button", { name: "Save invoice settings" }).click();
    await expect(page.getByText("Invoice settings saved")).toBeVisible();
    await expect(section.getByTestId("tax-warnings")).toContainText("GSTIN is not set");
    await section.getByLabel("GSTIN").fill("22AAAAA0000A1Z5");
    await section.getByLabel("Place of supply").fill("29");
    await section.getByLabel("HSN or SAC code", { exact: true }).fill("999692");
    await section.getByRole("button", { name: "Save invoice settings" }).click();
    await expect(section.getByTestId("tax-warnings")).toHaveCount(0);
    await expect(section.getByLabel("Tax rate (%)")).toHaveValue("12.5");

    await page.goto("/reports");
    const runs = page.getByRole("region", { name: "Scheduled report runs" });
    await expect(runs.getByText(/revision 1/).first()).toBeVisible();
    await runs.getByRole("button", { name: /View report run/ }).first().click();
    await expect(page.getByRole("dialog").getByText(/Business date/)).toBeVisible();
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });
});
