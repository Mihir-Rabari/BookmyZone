import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CREDS, login, setTheme, watch } from "./helpers";

/** Open a Radix select by its label and pick an option. */
async function pick(page: Page, label: string | RegExp, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

async function nav(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name, exact: true }).click();
}

test.describe("customers", () => {
  test("list, validation, create, profile, archive and restore", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Customers");
    await expect(page.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Customers" })).toContainText("Asha Kulkarni");

    // search narrows the list and survives in the URL
    await page.getByLabel("Search").fill("Rohan");
    await expect(page).toHaveURL(/q=Rohan/);
    await expect(page.getByRole("table", { name: "Customers" })).not.toContainText("Asha Kulkarni");
    await page.getByLabel("Search").fill("zzz-none");
    await expect(page.getByText("No customers match your search")).toBeVisible();
    await page.getByRole("button", { name: "Reset filters" }).click();

    // validation
    await page.getByRole("button", { name: "New customer" }).click();
    await page.getByRole("button", { name: "Create customer" }).click();
    await expect(page.getByText("Enter the customer name")).toBeVisible();
    await expect(page.getByText("Enter a phone number")).toBeVisible();
    await page.getByLabel("Name").fill("Meera Joshi");
    await page.getByLabel("Phone").fill("12");
    await page.getByRole("button", { name: "Create customer" }).click();
    await expect(page.getByText(/Enter 10 to 13 digits/)).toBeVisible();
    await page.getByLabel("Phone").fill("9876543210");
    await page.getByRole("button", { name: "Create customer" }).click();

    // profile
    await expect(page.getByRole("heading", { level: 1, name: "Meera Joshi" })).toBeVisible();
    // Customer ID, plan and spend are not in the published customer DTO, so they are not shown.
    await expect(page.getByText("No paid memberships")).toBeVisible();
    await page.getByRole("tab", { name: "Rewards and ledger" }).click();
    await expect(page.getByRole("progressbar", { name: "Progress to next reward" })).toBeVisible();
    await page.getByRole("tab", { name: "Booking history" }).click();
    await expect(page.getByText("No bookings yet")).toBeVisible();

    // archive requires confirmation, restore is direct
    await page.getByRole("button", { name: "Archive" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archive customer" }).click();
    await expect(page.getByText("This customer is archived")).toBeVisible();
    await page.getByRole("button", { name: "Restore customer" }).click();
    await expect(page.getByText("This customer is archived")).toBeHidden();

    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("adds a membership from the profile", async ({ page }) => {
    await login(page);
    await nav(page, "Customers");
    await page.getByRole("link", { name: "Priya Nair" }).click();
    await page.getByRole("button", { name: "Add membership" }).click();
    await expect(page.getByText("UPI is not available for paid memberships.")).toBeVisible();
    await page.getByRole("combobox", { name: /Payment method/ }).click();
    await expect(page.getByRole("option", { name: "Cash" })).toBeVisible();
    await expect(page.getByRole("option", { name: "UPI" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add membership" }).last().click();
    await expect(page.getByRole("alert").filter({ hasText: "Choose a plan" })).toBeVisible();
    await pick(page, /^Plan/, "Gold monthly");
    await page.getByRole("button", { name: "Add membership" }).last().click();
    await expect(page.getByRole("table", { name: "Customer memberships" })).toContainText("Gold monthly");
  });
});

test.describe("memberships", () => {
  test("builds a compound rule plan and previews eligibility", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Memberships");
    await expect(page.getByRole("table", { name: "Membership plans" })).toContainText("Premium PC pass");

    await page.getByRole("button", { name: "New plan" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByTestId("pending-policy-notice")).toBeVisible();
    await sheet.getByRole("button", { name: "Create plan" }).click();
    await expect(sheet.getByText("Enter a plan name")).toBeVisible();
    await sheet.getByLabel(/Plan name/).fill("Solo tactical pass");
    await sheet.getByLabel(/Price \(INR\)/).fill("499.50");
    await sheet.getByRole("button", { name: "Add rule" }).click();
    const rule = sheet.getByRole("group", { name: "Rule 1" });
    await rule.getByLabel(/Rule name/).fill("Solo on PC");
    await rule.getByRole("checkbox", { name: "Gaming PC" }).click();
    await rule.getByRole("group", { name: "Games", exact: true }).getByRole("checkbox", { name: "Tactical Squad" }).click();
    await rule.getByLabel(/Exact player count/).fill("1");
    await rule.getByLabel(/Included minutes/).fill("120");
    await sheet.getByRole("button", { name: "Create plan" }).click();

    await expect(page.getByRole("table", { name: "Membership plans" })).toContainText("Solo tactical pass");
    await expect(page.getByRole("table", { name: "Membership plans" })).toContainText("₹499.50");

    // reopen and preview: no station type chosen, so the server denies and explains why
    await page.getByRole("button", { name: "Edit and preview Solo tactical pass" }).click();
    const edit = page.getByRole("dialog");
    // The server evaluates a concrete booking: a station and a start are required.
    await edit.getByRole("button", { name: "Check eligibility" }).click();
    await expect(edit.getByRole("alert").filter({ hasText: "Choose a station" })).toBeVisible();
    await expect(edit.getByText("Enter when the booking starts")).toBeVisible();
    await edit.getByLabel(/^Start/).fill("2030-01-07T10:00");
    await pick(page, /^Station$/, "Console 1");
    await edit.getByRole("button", { name: "Check eligibility" }).click();
    const result = edit.getByTestId("preview-result");
    await expect(result).toContainText("Not eligible");
    await expect(result).toContainText("Solo on PC");
    await pick(page, "Station type", "Gaming PC");
    await pick(page, /^Station$/, "PC 3");
    await pick(page, "Game", "Tactical Squad");
    await edit.getByRole("button", { name: "Check eligibility" }).click();
    await expect(result).toContainText("Eligible");
    await expect(result).not.toContainText("Not eligible");

    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("plan builder sheet has no axe violations", async ({ page }) => {
    await login(page);
    await nav(page, "Memberships");
    await page.getByRole("button", { name: "New plan" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Add rule" }).click();
    await expect(page.getByRole("group", { name: "Rule 1" })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });

  test("archives and restores a plan", async ({ page }) => {
    await login(page);
    await nav(page, "Memberships");
    await page.getByRole("button", { name: "Archive Gold monthly" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archive plan" }).click();
    await expect(page.getByRole("table", { name: "Membership plans" })).not.toContainText("Gold monthly");
    await pick(page, "Status", "Archived");
    await page.getByRole("button", { name: "Restore Gold monthly" }).click();
    await expect(page.getByText("No membership plans")).toBeVisible();
  });

  test("shows and changes autopay consent on a customer membership", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Memberships");
    await page.getByRole("tab", { name: "Customer memberships" }).click();
    await page.getByRole("link", { name: "Open Gold monthly membership" }).click();
    await expect(page.getByTestId("consent-status")).toHaveText("No autopay consent");
    await expect(page.getByRole("list", { name: "Autopay policy" })).toContainText("not retried automatically");
    await expect(page.getByRole("list", { name: "How included minutes are used" })).toContainText("Forfeited: Lost when a no-show is confirmed.");
    await expect(page.getByRole("region", { name: "Included minutes" })).toContainText("Reserved");
    await page.getByRole("button", { name: "Record consent" }).click();
    const form = page.getByRole("form", { name: "Record autopay consent" });
    await form.getByRole("button", { name: "Record consent" }).click();
    await expect(form.getByText("Enter the provider mandate id")).toBeVisible();
    await form.getByLabel(/Provider mandate id/).fill("mandate-1");
    await form.getByLabel(/Scope/).fill("Renewal of Gold monthly");
    await form.getByLabel(/Evidence reference/).fill("form-77");
    await form.getByRole("button", { name: "Record consent" }).click();
    await expect(form.getByText("Confirm the customer's explicit agreement")).toBeVisible();
    await form.getByRole("checkbox").check();
    await form.getByRole("button", { name: "Record consent" }).click();
    await expect(page.getByTestId("consent-status")).toHaveText("Autopay consent granted");
    const autopay = page.getByRole("region", { name: "Autopay" });
    await expect(autopay.getByText("Active", { exact: true })).toBeVisible();
    await expect(autopay.getByRole("list", { name: "Renewal charges" })).toContainText("skipped");
    await page.getByRole("button", { name: "Revoke consent" }).click();
    const revoke = page.getByRole("form", { name: "Revoke autopay consent" });
    await revoke.getByLabel(/Provider mandate id/).fill("mandate-1");
    // Revoking needs only the mandate (the request schema makes scope and evidence optional).
    await expect(revoke.getByLabel(/Scope/)).toHaveCount(0);
    await revoke.getByRole("button", { name: "Revoke consent" }).click();
    await expect(page.getByTestId("consent-status")).toHaveText("Autopay consent revoked");
    await page.getByRole("button", { name: "Cancel renewal" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel renewal" }).click();
    await expect(page.getByRole("button", { name: "Renewal already cancelled" })).toBeDisabled();
    expect(d.consoleErrors).toEqual([]);
  });
});

test.describe("loyalty", () => {
  test("creates a program and shows customer progress", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Loyalty");
    await expect(page.getByRole("table", { name: "Loyalty programs" })).toContainText("Play 10 get 1");
    await expect(page.getByTestId("pending-policy-notice")).toBeVisible();
    await page.getByRole("button", { name: "New program" }).click();
    await page.getByRole("button", { name: "Create program" }).click();
    await expect(page.getByText("Enter a program name")).toBeVisible();
    await page.getByLabel(/Program name/).fill("Weekend 5 get 1");
    await page.getByLabel(/Reward minutes earned/).fill("0");
    await page.getByRole("button", { name: "Create program" }).click();
    await expect(page.getByText(/Reward minutes must be a whole number from 1/)).toBeVisible();
    await page.getByLabel(/Reward minutes earned/).fill("30");
    await page.getByRole("button", { name: "Create program" }).click();
    await expect(page.getByRole("table", { name: "Loyalty programs" })).toContainText("Weekend 5 get 1");

    await pick(page, "Customer", "Asha Kulkarni");
    await expect(page.getByRole("progressbar", { name: "Progress to next reward" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Reward ledger" })).toContainText("Earned");
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });
});

test.describe("accessibility and responsiveness", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`no axe violations on customers, memberships and loyalty (${theme})`, async ({ page }) => {
      await login(page);
      await setTheme(page, theme);
      for (const name of ["Customers", "Memberships", "Loyalty"]) {
        await nav(page, name);
        await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
        await expect(page.locator("[data-state=loading]")).toHaveCount(0);
        const results = await new AxeBuilder({ page }).analyze();
        expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
      }
    });
  }

  for (const [w, h] of [[1440, 900], [820, 1180], [390, 844]] as const) {
    test(`screens fit the viewport at ${w}px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.goto("/login");
      await page.getByLabel("Email").fill(CREDS.email);
      await page.getByLabel("Password").fill(CREDS.password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByLabel("Authentication code").fill(CREDS.code);
      await page.getByRole("button", { name: "Verify" }).click();
      await expect(page.getByRole("main")).toBeVisible();
      for (const [name, path] of [["Customers", "/customers"], ["Memberships", "/memberships"], ["Loyalty", "/loyalty"]]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
        await expect(page.locator("[data-state=loading]")).toHaveCount(0);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);
        await page.screenshot({ path: `e2e/screenshots/cm-${name.toLowerCase()}-${w}.png` });
      }
    });
  }
});
