import type { Page } from "@playwright/test";
import { expect, go, names, pick, setTheme, shot, signIn, test, chooseKeepIfAsked, type Theme } from "./support";

// Round 3 flows that earlier runs could not reach (BLOCKERS B-012): attention resolution, no-show, adjust arrival,
// UPI and Razorpay bookings, an accessory and a part payment in a booking, loyalty earn and redeem, calendar drag.
// The payment provider is the backend's mock gateway: nothing here proves a real UPI or Razorpay capture.
test.setTimeout(240_000);

const next = (page: Page) => page.getByRole("button", { name: "Next", exact: true }).click();

/** The Start input holds venue local time "YYYY-MM-DDTHH:MM". Moves it by whole days (the venue has no DST: Asia/Kolkata). */
async function startPlusDays(page: Page, days: number): Promise<string> {
  const input = page.getByRole("textbox", { name: "Start", exact: true });
  const current = await input.inputValue();
  const [date, time] = current.split("T");
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  const moved = d.toISOString().slice(0, 10);
  await input.fill(`${moved}T${time}`);
  return moved;
}

interface Opts {
  customer: string;
  station: string;
  game: string;
  method: RegExp;
  walkIn?: boolean;
  days?: number;
  accessory?: string;
  players?: number;
  paidNow?: string;
  reward?: string;
}

/** Drives the wizard to "Booking created". Returns the booking date (venue local, YYYY-MM-DD) and the quote text. */
async function book(page: Page, o: Opts): Promise<{ date: string; quote: string }> {
  await go(page, "/bookings/new", /New booking/);
  await pick(page, "Customer", o.customer);
  await next(page);
  await pick(page, "Station", o.station);
  await next(page);
  await page.getByLabel("Number of players").fill(String(o.players ?? 2));
  await next(page);
  await pick(page, "Game", o.game);
  await next(page);
  if (o.accessory) await pick(page, /Accessory/, o.accessory);
  await next(page);
  let date = "";
  if (o.walkIn) await page.getByLabel("Walk-in, starts now").click();
  else date = await startPlusDays(page, o.days ?? 1);
  await page.getByLabel("Duration (minutes)").fill("60");
  await next(page);
  if (o.reward) {
    await page.getByLabel(/Reward minutes to use/).fill(o.reward);
    await page.getByRole("button", { name: "Refresh quote" }).click();
    await expect(page.getByTestId("quote-benefits")).toContainText("Reward minutes applied");
  }
  const quote = page.getByRole("group", { name: "Itemized quote" });
  await expect(quote).toContainText("Total");
  const quoteText = await quote.innerText();
  await next(page);
  await pick(page, "Payment method", o.method);
  if (o.paidNow) {
    await page.getByLabel(/Amount to pay now/).fill(o.paidNow);
    await expect(page.getByTestId("remaining-due")).toBeVisible();
  }
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page.getByRole("heading", { name: "Booking created" })).toBeVisible();
  return { date, quote: quoteText };
}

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
  for (let i = 0; i < 24; i++) {
    await go(page, "/attention", "Attention");
    // Wait for the list or its empty state: isVisible() does not wait for the query to finish.
    await expect(page.getByRole("list", { name: "Attention cases" }).or(page.getByRole("heading", { name: "Nothing needs attention" }))).toBeVisible();
    if (await card.first().isVisible()) return card.first();
    await page.waitForTimeout(10_000);
  }
  await expect(card.first()).toBeVisible();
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
        await page.getByRole("button", { name: "Create station" }).click();
        await expect(page.getByRole("table", { name: "Station list" })).toContainText(name);
      }
      // The backend stores game compatibility per station; the UI edits it per station type. A new station is not compatible
      // until the game is saved again (found by this run: availability answered no slots). Saving expands the type to its stations.
      await go(page, "/games", "Games");
      await page.getByRole("button", { name: `Edit ${n.game}` }).click();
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
      const ms = Date.now();
      await page.waitForTimeout(60_000 - (ms % 60_000) + 1_000);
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

    test(`UPI and Razorpay bookings wait for the provider; no capture is claimed (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      for (const [station, method] of [[n.s1, /UPI/], [station2, /Razorpay/]] as const) {
        await book(page, { customer: n.customer, station, game: n.game, method, days: 1 });
        await expect(page.getByText(/Waiting for the payment provider/)).toBeVisible();
        await expect(page.getByText("Pending payment", { exact: true }).first()).toBeVisible();
        await diag.idle();
      }
      await shot(page, "flows-provider-pending", theme);
    });

    test(`an accessory and a part payment: dues appear, then a confirmed booking is moved on the calendar (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      const { date, quote } = await book(page, { customer: n.customer, station: n.s1, game: n.game, method: /Cash/, days: 2, accessory: n.accessory, paidNow: "1" });
      expect(quote).toContain("Total");
      await page.getByRole("link", { name: "Open booking" }).click();
      // The booking holds one unit of the (included free) accessory.
      await expect(page.getByText("1 unit")).toBeVisible();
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
      await page.getByRole("button", { name: "New program" }).click();
      await page.getByLabel(/Program name/).fill(`Flow earn ${theme}`);
      await page.getByLabel(/Paid minutes needed/).fill("60");
      await page.getByLabel(/Reward minutes earned/).fill("30");
      await page.getByLabel(/Accumulation window/).fill("30");
      await page.getByLabel(/Reward expiry/).fill("30");
      await page.getByRole("button", { name: "Create program" }).click();
      await expect(page.getByRole("table", { name: "Loyalty programs" })).toContainText(`Flow earn ${theme}`);

      await book(page, { customer: loyal, station: s5, game: n.game, method: /Cash/, walkIn: true });
      await page.getByRole("link", { name: "Open booking" }).click();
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
