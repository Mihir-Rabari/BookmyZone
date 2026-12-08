import { expect, go, localInput, names, pick, setTheme, shot, signIn, test, type Theme } from "./support";

test.setTimeout(90_000);

for (const theme of ["light", "dark"] as Theme[]) {
  const n = names(theme);
  const phone = theme === "light" ? "9876543210" : "9876543211";
  test.describe.serial(`customers, loyalty, memberships ${theme}`, () => {
    test(`customers: validation, create, profile, archive, restore (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/customers", "Customers");
      await page.getByRole("button", { name: "New customer" }).click();
      await page.getByRole("button", { name: "Create customer" }).click();
      await expect(page.getByText("Enter the customer name")).toBeVisible();
      await page.getByLabel("Name").fill(n.customer);
      await page.getByLabel("Phone").fill("12");
      await page.getByRole("button", { name: "Create customer" }).click();
      await expect(page.getByText(/Enter 10 to 13 digits/)).toBeVisible();
      await page.getByLabel("Phone").fill(phone);
      await page.getByRole("button", { name: "Create customer" }).click();
      await expect(page.getByRole("heading", { level: 1, name: n.customer })).toBeVisible();
      await page.getByRole("tab", { name: "Rewards and ledger" }).click();
      await diag.idle();
      await page.getByRole("tab", { name: "Booking history" }).click();
      await diag.idle();
      await shot(page, "people-customer-profile", theme);
      await page.getByRole("button", { name: "Archive" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Archive customer" }).click();
      await expect(page.getByText("This customer is archived")).toBeVisible();
      await page.getByRole("button", { name: "Restore customer" }).click();
      await expect(page.getByText("This customer is archived")).toBeHidden();
      await go(page, "/customers", "Customers");
      await page.getByLabel("Search").fill(n.customer);
      await expect(page.getByRole("table", { name: "Customers" })).toContainText(n.customer);
    });

    test(`loyalty program (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/loyalty", "Loyalty");
      await page.getByRole("button", { name: "New loyalty" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Next" }).click();
      await expect(dialog.getByText("Give the loyalty a name")).toBeVisible();
      await dialog.getByLabel(/^Name/).fill(`Play 5 get 1 ${theme}`);
      await dialog.getByLabel(/Paid hours needed/).fill("0");
      await dialog.getByRole("button", { name: "Next" }).click();
      await expect(dialog.getByText(/Enter hours above 0/).first()).toBeVisible();
      await dialog.getByLabel(/Paid hours needed/).fill("5");
      await dialog.getByLabel(/Reward hours/).fill("1");
      await dialog.getByRole("button", { name: "Next" }).click();
      await dialog.getByRole("button", { name: "Next" }).click();
      // Loyalties that cover the same things need different priorities, or the overlap check refuses to save.
      await dialog.getByRole("textbox", { name: "Priority" }).fill(theme === "dark" ? "120" : "110");
      await dialog.getByRole("button", { name: "Create loyalty" }).click();
      await expect(page.getByRole("table", { name: "Loyalties" })).toContainText(`Play 5 get 1 ${theme}`);
      await pick(page, "Customer", n.customer);
      await diag.idle();
      await shot(page, "people-loyalty", theme);
    });

    test(`membership plan, customer membership, autopay panel (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/memberships", "Memberships");
      await page.getByRole("button", { name: "New plan" }).click();
      const sheet = page.getByRole("dialog");
      await sheet.getByRole("button", { name: "Create plan" }).click();
      await expect(sheet.getByText("Enter a plan name")).toBeVisible();
      await sheet.getByLabel(/Plan name/).fill(`Gold ${theme}`);
      await sheet.getByLabel(/Price \(INR\)/).fill("499.50");
      await sheet.getByRole("button", { name: "Add rule" }).click();
      const rule = sheet.getByRole("group", { name: "Rule 1" });
      await rule.getByLabel(/Rule name/).fill("Solo");
      await rule.getByRole("checkbox", { name: n.type }).click();
      await rule.getByLabel(/Exact player count/).fill("1");
      await rule.getByLabel(/Included minutes/).fill("120");
      await sheet.getByRole("button", { name: "Create plan" }).click();
      await expect(page.getByRole("table", { name: "Membership plans" })).toContainText(`Gold ${theme}`);
      await page.getByRole("button", { name: `Edit and preview Gold ${theme}` }).click();
      const edit = page.getByRole("dialog");
      await edit.getByRole("button", { name: "Check eligibility" }).click();
      await expect(edit.getByText("Enter when the booking starts")).toBeVisible();
      await edit.getByLabel(/^Start/).fill(localInput(new Date(Date.now() + 26 * 3_600_000)));
      await pick(page, /^Station$/, n.s1);
      await edit.getByLabel(/Players/).fill("1");
      await edit.getByRole("button", { name: "Check eligibility" }).click();
      await expect(edit.getByTestId("preview-result")).toContainText("Eligible");
      await diag.idle();
      await shot(page, "people-membership-plan", theme);
      await page.keyboard.press("Escape");

      await go(page, "/customers", "Customers");
      await page.getByRole("link", { name: n.customer }).first().click();
      await page.getByRole("button", { name: "Add membership" }).click();
      await pick(page, /^Plan/, `Gold ${theme}`);
      await page.getByRole("button", { name: "Add membership" }).last().click();
      await expect(page.getByRole("table", { name: "Customer memberships" })).toContainText(`Gold ${theme}`);

      await go(page, "/memberships", "Memberships");
      await page.getByRole("tab", { name: "Customer memberships" }).click();
      await page.getByRole("link", { name: `Open Gold ${theme} membership` }).first().click();
      // Autopay and renewal controls are hidden (UPI memberships are renewed by hand), see DECISIONS.md.
      await expect(page.getByRole("region", { name: "Autopay", exact: true })).toHaveCount(0);
      await expect(page.getByText(`Gold ${theme}`).first()).toBeVisible();
      await diag.idle();
      await shot(page, "people-membership-detail", theme);
    });
  });
}
