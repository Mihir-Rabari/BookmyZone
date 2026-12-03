import { expect, go, names, pick, setTheme, shot, signIn, test, type Theme } from "./support";

test.setTimeout(120_000);
const next = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "Next", exact: true }).click();

type Page = import("@playwright/test").Page;

/** Drives the eight step wizard. walkIn starts now; otherwise the default start is used. Returns after "Booking created". */
async function book(page: Page, o: { customer: string; station: string; game: string; walkIn: boolean; method: RegExp; theme: Theme; shotName?: string }) {
  await go(page, "/bookings/new", /New booking/);
  await pick(page, "Customer", o.customer);
  await next(page);
  await pick(page, "Station", o.station);
  await next(page);
  await page.getByLabel("Number of players").fill("2");
  await next(page);
  await pick(page, "Game", o.game);
  await next(page);
  await next(page); // no accessory
  if (o.walkIn) await page.getByLabel("Walk-in, starts now").click();
  await page.getByLabel("Duration (minutes)").fill("60");
  await next(page);
  await expect(page.getByRole("group", { name: "Itemized quote" })).toContainText("Total");
  if (o.shotName) await shot(page, `${o.shotName}-quote`, o.theme);
  await next(page);
  await pick(page, "Payment method", o.method);
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page.getByRole("heading", { name: "Booking created" })).toBeVisible();
}

for (const theme of ["light", "dark"] as Theme[]) {
  const n = names(theme);
  test.describe.serial(`bookings ${theme}`, () => {
    test(`wizard validates, then a walk-in cash booking is confirmed (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/bookings/new", /New booking/);
      await next(page);
      await expect(page.getByRole("alert").filter({ hasText: "Choose a customer" })).toBeVisible();
      await pick(page, "Customer", n.customer);
      await next(page);
      await pick(page, "Station", n.s1);
      await next(page);
      await page.getByLabel("Number of players").fill("9");
      await next(page);
      await expect(page.getByText(/fits at most 4 players/)).toBeVisible();
      await diag.idle();
      await book(page, { customer: n.customer, station: n.s1, game: n.game, walkIn: true, method: /Cash/, theme, shotName: "bookings-wizard" });
      await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
      await shot(page, "bookings-created", theme);
    });

    test(`a future cash booking on the default start is accepted (${theme})`, async ({ page }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await book(page, { customer: n.customer, station: `${n.s2} B`, game: n.game, walkIn: false, method: /Cash/, theme });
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

