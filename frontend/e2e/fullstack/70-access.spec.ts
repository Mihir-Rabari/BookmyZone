import { expect, go, names, pick, setTheme, shot, signIn, stack, test, type Theme } from "./support";

test.setTimeout(60_000);

for (const theme of ["light", "dark"] as Theme[]) {
  const n = names(theme);
  test.describe.serial(`venues, roles and read screens ${theme}`, () => {
    test(`venue selection scopes every list to the chosen venue (${theme})`, async ({ page, diag }) => {
      const env = stack();
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/stations", "Stations");
      await expect(page.getByRole("table", { name: "Station list" })).toContainText(n.s1);
      await pick(page, "Venue", env.venue2Name);
      await expect(page.getByRole("table", { name: "Station list" })).toHaveCount(0);
      await expect(page.getByText(/No stations yet|No stations/i).first()).toBeVisible();
      await diag.idle();
      await go(page, "/bookings", "Bookings");
      await expect(page.getByRole("table", { name: "Bookings" })).toHaveCount(0);
      await shot(page, "access-venue-2-empty", theme);
      await pick(page, "Venue", env.venueName);
      await expect(page.getByRole("table", { name: "Bookings" })).toBeVisible();
    });

    test(`manager is limited to their venue (${theme})`, async ({ page, diag }) => {
      await signIn(page, "manager");
      await setTheme(page, theme);
      await expect(page.getByRole("combobox", { name: "Venue" })).toHaveCount(0);
      await go(page, "/stations", "Stations");
      await expect(page.getByRole("table", { name: "Station list" })).toContainText(n.s1);
      await diag.idle();
    });

    test(`overview, live floor views, calendar views, audit filters, attention (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/overview", "Overview");
      await expect(page.getByRole("region", { name: "Key figures" })).toBeVisible();
      await diag.idle();
      await shot(page, "access-overview", theme);

      await go(page, "/live-floor?view=list", "Live Floor");
      await expect(page.getByRole("table", { name: "Stations" })).toContainText(n.s1);
      await go(page, "/live-floor?status=offline&view=list", "Live Floor");
      await diag.idle();

      await go(page, "/calendar?range=month", "Calendar");
      await expect(page.getByRole("grid", { name: "Month calendar" })).toBeVisible();
      await go(page, "/calendar?range=week", "Calendar");
      await go(page, "/calendar?view=kanban", "Calendar");
      await expect(page.getByRole("region", { name: "Today" })).toBeVisible();
      await go(page, "/calendar?view=gantt", "Calendar");
      await expect(page.getByRole("region", { name: "Station timeline" })).toBeVisible();
      await diag.idle();
      await shot(page, "access-calendar-gantt", theme);

      await go(page, "/audit", "Audit Log");
      await page.getByLabel("Action").fill("booking.cancelled");
      await diag.idle();
      await expect(page.getByRole("table", { name: "Audit log" })).toBeVisible();
      await page.getByRole("button", { name: "Reset filters" }).click();

      await go(page, "/attention", "Attention Needed");
      await diag.idle();
    });

    test(`memberships: renewal and autopay controls stay hidden (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/memberships", "Memberships");
      await page.getByRole("tab", { name: "Customer memberships" }).click();
      await page.getByRole("link", { name: `Open Gold ${theme} membership` }).first().click();
      // UPI memberships are renewed by hand: no renew, cancel renewal or autopay controls (same rule as the mock spec).
      await expect(page.getByText(`Gold ${theme}`).first()).toBeVisible();
      await expect(page.getByRole("button", { name: /Renew|Cancel renewal/ })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Autopay", exact: true })).toHaveCount(0);
      await diag.idle();
      await shot(page, "access-membership-renewal", theme);
    });
  });
}
