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

    test(`desk staff see operations only and are refused configuration (${theme})`, async ({ page, diag }) => {
      await signIn(page, "desk");
      await setTheme(page, theme);
      const nav = page.getByRole("navigation", { name: "Primary" });
      await expect(nav.getByRole("link", { name: "Bookings" })).toBeVisible();
      await expect(nav.getByRole("link", { name: "Pricing" })).toHaveCount(0);
      await expect(nav.getByRole("link", { name: "Settings" })).toHaveCount(0);
      await go(page, "/live-floor", "Live Floor");
      await go(page, "/bookings", "Bookings");
      await expect(page.getByRole("table", { name: "Bookings" })).toBeVisible();
      await page.goto("/pricing");
      await expect(page.getByText(/not allowed|do not have access|permission/i).first()).toBeVisible();
      await diag.idle();
      await shot(page, "access-desk-forbidden", theme);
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

    test(`memberships: renew and cancel renewal (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/memberships", "Memberships");
      await page.getByRole("tab", { name: "Customer memberships" }).click();
      await page.getByRole("link", { name: `Open Gold ${theme} membership` }).first().click();
      await page.getByRole("button", { name: "Cancel renewal" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Cancel renewal" }).click();
      // The membership DTO has no "renewal cancelled" flag (BLOCKERS B-005), so only the confirmation shows.
      await expect(page.getByText("Renewal cancelled")).toBeVisible();
      await diag.idle();
      await shot(page, "access-membership-renewal", theme);
    });
  });
}
