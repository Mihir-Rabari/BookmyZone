import { expect, go, names, setTheme, shot, signIn, test, type Theme } from "./support";

test.setTimeout(45_000);

for (const theme of ["light", "dark"] as Theme[]) {
  const n = names(theme);
  test.describe.serial(`finance and reports ${theme}`, () => {
    test(`payments, refund request, refunds list, invoices and receipt (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/payments", "Payments");
      const payments = page.getByRole("table", { name: "Payments" });
      await expect(payments).toBeVisible();
      await expect(payments).toContainText(/cash/i);
      // A cancelled booking's payment is already fully refunded: refund from one that still holds money.
      await payments.getByRole("row").filter({ hasNotText: /Refunded/ }).getByRole("button", { name: /^View payment/ }).first().click();
      const form = page.getByRole("form", { name: "Request refund" });
      await form.getByLabel(/Refund amount/).fill("0.5");
      await form.getByRole("button", { name: "Request refund" }).click();
      await expect(form.getByText(/needs a reason of at least 10 characters/)).toBeVisible();
      // U-11: the refund route is the override: step-up (the owner signed in with an authenticator code) and a reason.
      await expect(form.getByText(/MFA step-up/)).toBeVisible();
      await form.getByLabel(/Reason/).fill(`Customer left early ${theme}`);
      await form.getByRole("button", { name: "Request refund" }).click();
      await expect(page.getByText("Refund requested")).toBeVisible();
      await diag.idle();
      await shot(page, "finance-payment-detail", theme);
      await page.getByRole("button", { name: "View receipt" }).click();
      await expect(page.getByRole("article", { name: /Receipt/ })).toBeVisible();
      await shot(page, "finance-receipt", theme);
      await page.keyboard.press("Escape");

      await go(page, "/refunds", "Refunds");
      await expect(page.getByRole("table", { name: "Refunds" })).toContainText(`Customer left early ${theme}`);
      await shot(page, "finance-refunds", theme);

      await go(page, "/invoices", "Invoices");
      const invoices = page.getByRole("table", { name: "Invoices and receipts" });
      await expect(invoices).toBeVisible();
      await invoices.getByRole("button", { name: /^View / }).first().click();
      await expect(page.getByRole("article").first()).toBeVisible();
      await expect(page.getByText("Printable text")).toBeVisible();
      await shot(page, "finance-invoice", theme);
      await page.keyboard.press("Escape");

      await go(page, "/dues", "Dues");
      await diag.idle();
      await shot(page, "finance-dues", theme);
    });

    test(`booking invoice panel and customer dues tab (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/bookings", "Bookings");
      await page.getByRole("table", { name: "Bookings" }).getByRole("link", { name: n.customer }).nth(0).click();
      await expect(page.getByRole("heading", { name: "Invoice and dues" })).toBeVisible();
      await diag.idle();
      await shot(page, "finance-booking-invoice", theme);
      await go(page, "/customers", "Customers");
      await page.getByRole("link", { name: n.customer }).first().click();
      await page.getByRole("tab", { name: "Dues" }).click();
      await diag.idle();
    });

    test(`expenses, daily closing, audit (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/expenses", "Expenses");
      await page.getByRole("button", { name: /Record expense/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Save expense" }).click();
      await expect(dialog.getByText(/Enter an amount greater than zero/)).toBeVisible();
      await dialog.getByLabel(/Category/).click();
      await page.getByRole("option", { name: "Rent" }).click();
      await dialog.getByLabel(/Amount/).fill(theme === "light" ? "350.75" : "420.25");
      await dialog.getByLabel(/Receipt reference/).fill(`RCPT-${theme}`);
      await dialog.getByRole("button", { name: "Save expense" }).click();
      await expect(page.getByRole("table", { name: "Expenses" }).getByText(`RCPT-${theme}`)).toBeVisible();
      await diag.idle();
      await shot(page, "finance-expenses", theme);

      await go(page, "/daily-closing", "Daily Closing");
      if (theme === "light") {
        await page.getByLabel(/Counted cash/).fill("1");
        await expect(page.getByText(/Difference/).first()).toBeVisible();
        await page.getByRole("button", { name: "Close day" }).click();
        await expect(page.getByText(/A reason is required/)).toBeVisible();
        await page.getByLabel(/Reason/).fill(`Float adjustment ${theme}`);
        await page.getByRole("button", { name: "Close day" }).click();
      }
      // The light run closed today (the UI treats a closed day as final, B-006), so the dark run reads that back.
      // The backend preview carries no closing history, so only the closed state is shown after a reload.
      await expect(page.getByText(theme === "light" ? /Difference from expected/ : /is closed/)).toBeVisible();
      await diag.idle();
      await shot(page, "finance-daily-closing", theme);

      await go(page, "/audit", "Audit Log");
      await expect(page.getByRole("table", { name: "Audit log" })).toBeVisible();
      await diag.idle();
      await shot(page, "finance-audit", theme);
    });

    test(`reports, export download, invoice settings, report runs (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/reports", "Analytics and Reports");
      await expect(page.getByText("Total revenue")).toBeVisible();
      await expect(page.getByRole("table", { name: "Revenue data" })).toBeVisible();
      await page.getByRole("button", { name: "Occupancy", exact: true }).click();
      await expect(page.getByRole("table", { name: "Occupancy data" })).toBeVisible();
      await diag.idle();
      await shot(page, "finance-reports", theme);
      await page.getByRole("button", { name: /Start export/ }).click();
      const download = page.getByRole("button", { name: "Download file" });
      await expect(download).toBeVisible({ timeout: 30_000 });
      const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
      expect(file.suggestedFilename()).toMatch(/\.csv$/);

      await go(page, "/settings", "Settings");
      const section = page.getByRole("region", { name: "Invoice settings" });
      await section.getByLabel("Tax rate (%)").fill("120");
      await section.getByRole("button", { name: "Save invoice settings" }).click();
      await expect(section.getByText(/Enter a percentage from 0 to 100/)).toBeVisible();
      await section.getByLabel("Tax rate (%)").fill(theme === "light" ? "12.5" : "18");
      await section.getByRole("button", { name: "Save invoice settings" }).click();
      // U-8: a rate without GSTIN, place of supply or HSN or SAC is saved; the backend answers taxWarnings and the form shows them.
      await expect(page.getByText("Invoice settings saved").first()).toBeVisible();
      await section.getByLabel("GSTIN").fill("");
      await section.getByLabel("Place of supply").fill("");
      await section.getByLabel("HSN or SAC code", { exact: true }).fill("");
      await section.getByRole("button", { name: "Save invoice settings" }).click();
      await expect(section.getByTestId("tax-warnings")).toBeVisible();
      await expect(section.getByTestId("accountant-notice")).toContainText("Verify with your accountant");
      await expect(section.getByText("Tax exclusive", { exact: true })).toHaveCount(0);
      await diag.idle();
      await shot(page, "finance-tax-warnings", theme);
      // Test data in the GSTIN format only, not a real registration. The rate is test input, not a recommendation.
      await section.getByLabel("GSTIN").fill("22AAAAA0000A1Z5");
      await section.getByLabel("Place of supply").fill("29");
      await section.getByLabel("HSN or SAC code", { exact: true }).fill("999692");
      await section.getByRole("button", { name: "Save invoice settings" }).click();
      await expect(section.getByTestId("tax-warnings")).toHaveCount(0);
      await expect(section.getByLabel("Place of supply")).toHaveValue("29");
    });
  });
}
