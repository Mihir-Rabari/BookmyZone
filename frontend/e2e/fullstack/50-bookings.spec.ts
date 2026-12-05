import { bookFast, expect, go, names, pick, pickCustomer, setTheme, shot, signIn, stationChoices, test, type Theme } from "./support";

test.setTimeout(120_000);
const next = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "Next", exact: true }).click();

for (const theme of ["light", "dark"] as Theme[]) {
  const n = names(theme);
  test.describe.serial(`bookings ${theme}`, () => {
    test(`wizard validates, then a walk-in cash booking is confirmed in two steps (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/bookings/new", /New booking/);
      await next(page);
      await expect(page.getByRole("alert").filter({ hasText: "Choose a customer" })).toBeVisible();
      await pickCustomer(page, n.customer);
      expect((await stationChoices(page)).some((c) => c.startsWith(n.s1))).toBe(true);
      await pick(page, /^Station/, n.s1);
      await page.getByLabel("Number of players").fill("9");
      await expect(page.getByText(/fits at most 4 players/)).toBeVisible();
      await diag.idle();
      await bookFast(page, { customer: n.customer, station: n.s1, game: n.game, method: /Cash/, theme, shotName: "bookings-wizard" });
      await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
      await shot(page, "bookings-created", theme);
    });

    test(`the station that was just booked is no longer offered for the same time (${theme})`, async ({ page }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/bookings/new", /New booking/);
      await pickCustomer(page, n.customer);
      expect((await stationChoices(page)).some((c) => c.startsWith(n.s1))).toBe(false);
    });

    test(`a future cash booking on the default start is accepted (${theme})`, async ({ page }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await bookFast(page, { customer: n.customer, station: `${n.s2} B`, game: n.game, walkIn: false, method: /Cash/, theme });
    });
  });
}

for (const theme of ["light", "dark"] as Theme[]) {
  const n = names(theme);
  test.describe.serial(`booking operations ${theme}`, () => {
    test(`check in the walk-in, see it live, complete the session, read invoice and receipt (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/bookings", "Bookings");
      const table = page.getByRole("table", { name: "Bookings" });
      await expect(table).toContainText(n.customer);
      // newest first: the future booking is row 1, the walk-in row 2
      await table.getByRole("link", { name: n.customer }).nth(1).click();
      await expect(page.getByRole("heading", { level: 1, name: new RegExp(`Booking for ${n.customer}`) })).toBeVisible();
      await diag.idle();
      await shot(page, "bookings-detail", theme);
      await page.getByRole("button", { name: "Check in", exact: true }).click();
      await page.getByRole("dialog", { name: "Check in" }).getByRole("button", { name: "Check in", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Check in" })).toBeHidden();
      await diag.idle();

      await go(page, "/live-floor", "Live Floor");
      const card = page.getByRole("group", { name: n.s1 });
      await expect(card).toContainText(/In session|left of reserved time/);
      await shot(page, "operations-live-floor", theme);

      await go(page, "/sessions", "Sessions");
      await page.getByRole("button", { name: "Complete", exact: true }).first().click();
      await page.getByRole("dialog", { name: "Complete session" }).getByRole("button", { name: "Complete session" }).click();
      await expect(page.getByText("Session completed").first()).toBeVisible();
      await shot(page, "operations-sessions", theme);

      // Issue #4: the station is free again without a manual reload, on the live floor and in the booking dropdown.
      await go(page, "/live-floor", "Live Floor");
      await expect(page.getByRole("group", { name: n.s1 })).toContainText("Free now");
      await go(page, "/bookings/new", /New booking/);
      await pickCustomer(page, n.customer);
      expect((await stationChoices(page)).some((c) => c.startsWith(n.s1))).toBe(true);
    });

    test(`shift and cancel the future booking with a refund preview (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/bookings", "Bookings");
      await page.getByRole("table", { name: "Bookings" }).getByRole("link", { name: n.customer }).first().click();
      await page.getByRole("button", { name: "Shift", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Shift booking" });
      await dialog.getByRole("button", { name: "Find available slots" }).click();
      await dialog.getByRole("radio").last().check();
      await dialog.getByRole("button", { name: "Review shift" }).click();
      const confirm = page.getByRole("alertdialog", { name: "Confirm shift" });
      await expect(confirm.getByRole("button", { name: "Shift booking" })).toBeDisabled();
      await confirm.getByLabel(/Reason/).fill("Customer asked for a later slot");
      await confirm.getByRole("button", { name: "Shift booking" }).click();
      await expect(page.getByText(/Used \(1 of 1\)/)).toBeVisible();
      await diag.idle();

      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      const cancel = page.getByRole("dialog", { name: "Cancel booking" });
      await expect(cancel.getByRole("button", { name: "Cancel booking" })).toBeDisabled();
      await cancel.getByLabel(/Reason/).fill("Customer changed plans");
      await cancel.getByRole("button", { name: "Preview refund" }).click();
      await expect(cancel.getByLabel("Cancellation preview")).toContainText("Refund");
      await shot(page, "operations-cancel-preview", theme);
      await cancel.getByRole("button", { name: "Cancel booking" }).click();
      await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
    });
  });
}

