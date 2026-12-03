import { expect, setTheme, shot, signIn, test, type Theme } from "./support";

const ROUTES: [string, string][] = [
  ["/overview", "Overview"], ["/live-floor", "Live Floor"], ["/calendar", "Calendar"], ["/attention", "Attention Needed"],
  ["/bookings", "Bookings"], ["/sessions", "Sessions"], ["/customers", "Customers"], ["/memberships", "Memberships"],
  ["/loyalty", "Loyalty"], ["/stations", "Stations"], ["/station-types", "Station Types"], ["/games", "Games"],
  ["/accessories", "Accessories"], ["/inventory", "Inventory"], ["/maintenance", "Maintenance"], ["/payments", "Payments"],
  ["/refunds", "Refunds"], ["/invoices", "Invoices"], ["/dues", "Dues"], ["/expenses", "Expenses"],
  ["/daily-closing", "Daily Closing"], ["/reports", "Analytics and Reports"], ["/pricing", "Pricing"],
  ["/working-hours", "Working Hours"], ["/settings", "Settings"], ["/audit", "Audit Log"],
];

// Every screen against the real API, empty database, both themes: no error state, no console error, no failed request.
for (const theme of ["light", "dark"] as Theme[]) {
  test.describe(`routes ${theme}`, () => {
    test.setTimeout(240_000);
    test(`every screen loads against the real backend (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      void 0;
      const broken: string[] = [];
      for (const [path, title] of ROUTES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
        await diag.idle();
        const alerts = await page.locator('[data-state="error"]').allInnerTexts();
        if (alerts.length) broken.push(`${path}: ${alerts.join(" | ").replace(/\s+/g, " ")}`);
        await shot(page, `route${path.replace(/\//g, "-")}`, theme);
      }
      expect(broken, "screens that show an error state").toEqual([]);
    });
  });
}
