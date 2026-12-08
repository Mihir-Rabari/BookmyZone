import type { Page } from "@playwright/test";
import { bookFast, expect, go, names, pick, setTheme, shot, signIn, test, chooseKeepIfAsked, type Theme } from "./support";

// Round 3 flows that earlier runs could not reach (BLOCKERS B-012): attention resolution, no-show, adjust arrival,
// UPI and Razorpay bookings, an accessory and a part payment in a booking, loyalty earn and redeem, calendar drag.
// The payment provider is the backend's mock gateway: nothing here proves a real UPI or Razorpay capture.
test.setTimeout(240_000);

const book = bookFast;

async function setGrace(page: Page, minutes: string) {
  await go(page, "/settings", "Settings");
  await page.getByLabel(/Show-up grace/).fill(minutes);
  await page.getByRole("button", { name: "Preview impact" }).click();
  await expect(page.getByTestId("impact-preview")).toBeVisible();
  await chooseKeepIfAsked(page);
  await page.getByRole("button", { name: /Publish version \d+/ }).click();
  await expect(page.getByText(/Version \d+ published/)).toBeVisible();
  await expect(page.getByLabel(/Show-up grace/)).toHaveValue(minutes);
}

/** Opens /attention until a case for the station shows (the backend sweeps missed show-ups every 30 seconds). */
async function waitForCase(page: Page, station: string) {
  const card = page.getByRole("list", { name: "Attention cases" }).getByRole("listitem").filter({ hasText: station });
  // Reload until the case shows, up to four minutes; each round waits for the list or its empty state, not for a fixed time.
  await expect(async () => {
    await go(page, "/attention", "Attention");
    await expect(page.getByRole("list", { name: "Attention cases" }).or(page.getByRole("heading", { name: "Nothing needs attention" }))).toBeVisible();
    await expect(card.first()).toBeVisible({ timeout: 1_000 });
  }).toPass({ intervals: [10_000], timeout: 240_000 });
  return card.first();
}

for (const theme of ["light", "dark"] as Theme[]) {
  const n = names(theme);
  const station2 = `${n.s2} B`;
  const t = theme === "dark" ? "Dk" : "Lt";
  // Walk-ins start now, and the stations of the earlier specs can still be allocated to bookings made there.
  const [s3, s4, s5] = [`Zone ${t}3`, `Zone ${t}4`, `Zone ${t}5`];
  const loyal = `Loy ${theme === "dark" ? "Dk" : "Lt"}`;
  test.describe.serial(`flows ${theme}`, () => {
    test(`three more stations for the walk-ins of these flows (${theme})`, async ({ page }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/stations", "Stations");
      for (const name of [s3, s4, s5]) {
        await page.getByRole("button", { name: "New station" }).click();
        await page.getByLabel("Name").fill(name);
        await pick(page, /Station type/, n.type);
        await page.getByLabel(/Player capacity/).fill("4");
        await page.getByLabel("Price per hour").fill("100");
        await page.getByRole("button", { name: "Create station" }).click();
        await expect(page.getByRole("table", { name: "Station list" })).toContainText(name);
      }
      // The backend stores game compatibility per station; the UI edits it per station type. A new station is not compatible
      // until the type is ticked again on the game (found by this run: availability answered no slots).
      await go(page, "/games", "Games");
      await page.getByRole("button", { name: `Edit ${n.game}` }).click();
      // The dialog reads the stored list back: the type is no longer "whole" (its new stations are missing), so it shows unticked.
      // Ticking it again adds every station of the type.
      const wholeType = page.getByRole("checkbox", { name: n.type, exact: true });
      await expect(wholeType).not.toBeChecked();
      await wholeType.check();
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByRole("table", { name: "Game list" })).toContainText(n.game);
    });

    test(`show-up grace can be set to zero, then to two minutes so missed check-ins arise quickly (${theme})`, async ({ page }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await setGrace(page, "0");
      // Two minutes: a walk-in starts at the current minute (the wizard drops the seconds), so its deadline is 1 to 2 minutes ahead.
      await setGrace(page, "2");
      // The backend applies the show-up policy in force at the booking's scheduled start (found by a run: a walk-in that started at
      // 18:45:00 kept the 11 minute grace published before 18:45:31). Wait for the next minute so the next walk-ins start after it.
      const minute = Math.floor(Date.now() / 60_000);
      await expect.poll(() => Math.floor((Date.now() - 1_000) / 60_000), { intervals: [500], timeout: 70_000 }).toBeGreaterThan(minute);
    });

    test(`missed check-ins reach attention: resolve one as no-show, correct the arrival of the other (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      // Part payment: once this session is completed the rest is a due (U-9: dues are live or completed sessions).
      await book(page, { customer: n.customer, station: s4, game: n.game, method: /Cash/, walkIn: true, paidNow: "1" });
      await book(page, { customer: n.customer, station: s3, game: n.game, method: /Cash/, walkIn: true });

      const noShowCard = await waitForCase(page, s3);
      await expect(noShowCard).toContainText(n.customer);
      await shot(page, "flows-attention", theme);
      await noShowCard.getByRole("button", { name: "Resolve" }).click();
      const dialog = page.getByRole("dialog", { name: "Resolve attention case" });
      await dialog.getByRole("button", { name: "Resolve case" }).click();
      await expect(dialog.getByText("Choose how to resolve this case")).toBeVisible();
      await pick(page, "Action", /Mark no-show/);
      await dialog.getByLabel(/Reason/).fill(`Did not arrive ${theme}`);
      await dialog.getByRole("button", { name: "Resolve case" }).click();
      await expect(page.getByText("Case resolved").first()).toBeVisible();
      await expect(page.getByText(/Booking is now no show/).first()).toBeVisible();
      await diag.idle();

      // The other missed check-in: open the booking and correct the arrival (adjust arrival).
      const adjustCard = await waitForCase(page, s4);
      await adjustCard.getByRole("link", { name: "Open booking" }).click();
      await expect(page.getByRole("heading", { level: 1, name: /Booking for/ })).toBeVisible();
      await page.getByRole("button", { name: "Correct arrival" }).first().click();
      const arrival = page.getByRole("dialog", { name: "Correct actual arrival" });
      await arrival.getByRole("button", { name: "Correct arrival" }).click();
      await expect(arrival.getByText(/reason of at least 3 characters/)).toBeVisible();
      await arrival.getByLabel(/Reason/).fill(`Customer was at the desk ${theme}`);
      await arrival.getByRole("button", { name: "Correct arrival" }).click();
      await expect(page.getByText("Arrival corrected").first()).toBeVisible();
      await diag.idle();
      await shot(page, "flows-adjusted-arrival", theme);

      // Adjusting moves the booking to start at the actual arrival and makes it confirmed again (the case is resolved).
      // Check in at once (the grace is two minutes), then finish the session so the station is free again.
      await page.getByRole("button", { name: "Check in", exact: true }).click();
      await page.getByRole("dialog", { name: "Check in" }).getByRole("button", { name: "Check in", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Check in" })).toBeHidden();
      await diag.idle();
      await go(page, "/sessions", "Sessions");
      await page.getByRole("button", { name: "Complete", exact: true }).first().click();
      await page.getByRole("dialog", { name: "Complete session" }).getByRole("button", { name: "Complete session" }).click();
      await expect(page.getByText("Session completed").first()).toBeVisible();
      await diag.idle();

      // Collect cash against the customer's dues (POST /customers/{id}/dues/collect, oldest dues first).
      await go(page, "/customers", "Customers");
      await page.getByLabel("Search").fill(n.customer);
      await page.getByRole("link", { name: n.customer }).first().click();
      await page.getByRole("tab", { name: "Dues" }).click();
      await expect(page.getByTestId("payment-status").first()).toContainText(/partly paid|unpaid/);
      const collect = page.getByRole("form", { name: "Collect cash against dues" });
      await collect.getByLabel(/Cash collected/).fill("1");
      await collect.getByRole("button", { name: "Collect cash" }).click();
      await expect(page.getByText("Cash collected").first()).toBeVisible();
      await diag.idle();
      await shot(page, "flows-dues-collected", theme);
    });

    test(`show-up grace is restored to 10 (${theme})`, async ({ page }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await setGrace(page, "10");
    });

    test(`UPI bookings wait for an admin to confirm with a UTR, Razorpay is not offered, a reused UTR is refused (${theme})`, async ({ page, diag }) => {
      diag.allow(/409 .*confirm-payment/, "a UTR that is already recorded is refused with DUPLICATE_UTR (expected)");
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/bookings/new", /New booking/);
      await page.getByLabel(/Find customer/).fill(n.customer);
      await page.getByRole("button", { name: new RegExp(n.customer) }).first().click();
      await page.getByRole("combobox", { name: "Payment method" }).click();
      await expect(page.getByRole("option", { name: /Razorpay/ })).toHaveCount(0);
      await page.keyboard.press("Escape");
      const utr = `UTR${theme === "dark" ? "D" : "L"}${Date.now()}`.slice(0, 20);
      for (const [i, station] of [n.s1, station2].entries()) {
        await book(page, { customer: n.customer, station, game: n.game, method: /UPI/, days: 1 + i });
        await expect(page.getByText("Awaiting payment confirmation")).toBeVisible();
        await expect(page.getByText("Pending payment", { exact: true }).first()).toBeVisible();
        await diag.idle();
      }
      await shot(page, "flows-upi-awaiting", theme);

      await go(page, "/attention", "Attention");
      const cases = page.getByRole("list", { name: "Attention cases" }).getByRole("listitem").filter({ hasText: "Payment to confirm" });
      await expect(cases.first()).toBeVisible();
      const confirmOne = async (code: string) => {
        await cases.first().getByRole("button", { name: "Confirm payment" }).click();
        const dialog = page.getByRole("dialog", { name: "Confirm payment" });
        // The UTR is optional, but a typed one must be well formed.
        await dialog.getByLabel(/UTR number/).fill("12");
        await dialog.getByRole("button", { name: "Confirm payment" }).click();
        await expect(dialog.getByText(/Enter the UTR/)).toBeVisible();
        await dialog.getByLabel(/UTR number/).fill(code);
        await dialog.getByLabel(/Note/).fill("Checked in the bank app");
        await dialog.getByRole("button", { name: "Confirm payment" }).click();
        return dialog;
      };
      const before = await cases.count();
      await (async () => {
        const dialog = await confirmOne(utr);
        await expect(dialog).toBeHidden();
      })();
      await expect(cases).toHaveCount(before - 1);
      // The same UTR cannot confirm a second booking.
      const dialog = await confirmOne(utr);
      await expect(dialog.getByText("UTR already used")).toBeVisible();
      await diag.idle();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await shot(page, "flows-utr-duplicate", theme);

      await go(page, "/bookings", "Bookings");
      await page.getByRole("button", { name: "Confirmed", exact: true }).click();
      await expect(page.getByRole("table", { name: "Bookings" })).toContainText(`UTR ${utr.toUpperCase()}`);
      await page.getByRole("button", { name: "Unconfirmed", exact: true }).click();
      await expect(page.getByRole("table", { name: "Bookings" }).getByText("Awaiting confirmation").first()).toBeVisible();
    });

    test(`an accessory and a part payment: dues appear, then a confirmed booking is moved on the calendar (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      const { date, quote } = await book(page, { customer: n.customer, station: n.s1, game: n.game, method: /Cash/, days: 2, accessory: n.accessory, paidNow: "1" });
      expect(quote).toContain("Total");
      // The booking detail page lists the accessory it holds.
      await expect(page.getByRole("definition").filter({ hasText: n.accessory })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Invoice and dues" })).toBeVisible();
      await expect(page.getByText("This booking has an unpaid balance.")).toBeVisible();
      await diag.idle();
      await shot(page, "flows-part-payment", theme);

      await go(page, "/dues", "Dues");
      await expect(page.getByText(n.customer).first()).toBeVisible();
      await shot(page, "flows-dues", theme);

      // Calendar: drag the confirmed booking 15 minutes later (30 px at the default zoom), review, confirm.
      await page.goto(`/calendar?view=gantt&date=${date}`);
      const row = page.getByRole("row", { name: n.s1 });
      const event = row.getByRole("button", { name: /Booking on .*Alt plus arrow keys/ }).first();
      await expect(event).toBeVisible();
      // The timeline is 24 h at 120 px per hour and scrolls sideways: bring the booking on screen before using the mouse.
      await event.scrollIntoViewIfNeeded();
      const box = (await event.boundingBox())!;
      await page.mouse.move(box.x + 10, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 25, box.y + box.height / 2, { steps: 4 });
      await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 4 });
      await page.mouse.up();
      const dialog = page.getByRole("dialog", { name: "Shift booking" });
      await expect(dialog).toBeVisible();
      await shot(page, "flows-calendar-drag", theme);
      await dialog.getByRole("button", { name: "Find available slots" }).click();
      await dialog.getByRole("radio").first().check();
      await dialog.getByRole("button", { name: "Review shift" }).click();
      const confirm = page.getByRole("alertdialog", { name: "Confirm shift" });
      await confirm.getByLabel(/Reason/).fill(`Moved on the calendar ${theme}`);
      await confirm.getByRole("button", { name: "Shift booking" }).click();
      await expect(page.getByText("Booking shifted").first()).toBeVisible();
      await diag.idle();
    });

    test(`loyalty: a completed paid session earns reward minutes, a later booking redeems them (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/customers", "Customers");
      await page.getByRole("button", { name: "New customer" }).click();
      await page.getByLabel("Name").fill(loyal);
      await page.getByLabel("Phone").fill(theme === "dark" ? "9100000042" : "9100000041");
      await page.getByRole("button", { name: "Create customer" }).click();
      await expect(page.getByRole("heading", { level: 1, name: loyal })).toBeVisible();

      await go(page, "/loyalty", "Loyalty");
      await page.getByRole("button", { name: "New loyalty" }).click();
      const wizard = page.getByRole("dialog");
      await wizard.getByLabel(/^Name/).fill(`Flow earn ${theme}`);
      await wizard.getByLabel(/Paid hours needed/).fill("1");
      await wizard.getByLabel(/Reward hours/).fill("1");
      await wizard.getByRole("button", { name: "Next" }).click();
      await wizard.getByRole("button", { name: "Next" }).click();
      await wizard.getByRole("textbox", { name: "Priority" }).fill(theme === "dark" ? "140" : "130");
      await wizard.getByRole("button", { name: "Create loyalty" }).click();
      await expect(page.getByRole("table", { name: "Loyalties" })).toContainText(`Flow earn ${theme}`);

      await book(page, { customer: loyal, station: s5, game: n.game, method: /Cash/, walkIn: true });
      await page.getByRole("button", { name: "Check in", exact: true }).click();
      await page.getByRole("dialog", { name: "Check in" }).getByRole("button", { name: "Check in", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Check in" })).toBeHidden();
      await diag.idle();
      await go(page, "/sessions", "Sessions");
      await page.getByRole("button", { name: "Complete", exact: true }).first().click();
      await page.getByRole("dialog", { name: "Complete session" }).getByRole("button", { name: "Complete session" }).click();
      await expect(page.getByText("Session completed").first()).toBeVisible();
      await diag.idle();

      await go(page, "/customers", "Customers");
      await page.getByLabel("Search").fill(loyal);
      await page.getByRole("link", { name: loyal }).first().click();
      await page.getByRole("tab", { name: "Rewards and ledger" }).click();
      await expect(page.getByText("Reward hours available")).toBeVisible();
      await expect(page.getByRole("table", { name: "Reward ledger" })).not.toContainText("No ledger entries");
      await diag.idle();
      await shot(page, "flows-loyalty-earned", theme);

      // Redeem: the quote applies the reward minutes, the server decides how many.
      await book(page, { customer: loyal, station: n.s1, game: n.game, method: /Cash/, days: 3, reward: "30" });
      await shot(page, "flows-loyalty-redeemed", theme);
    });
  });
}
