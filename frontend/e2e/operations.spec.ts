import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { login, setTheme, watch } from "./helpers";

const SIZES = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "mobile", width: 390, height: 844 },
];

/** Venue-local date (Asia/Kolkata mock venue) of the seeded confirmed booking, two hours after the current hour. */
function seededBookingDate(): string {
  const ms = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 2 * 3_600_000;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

const noProblems = (d: ReturnType<typeof watch>) => {
  expect(d.consoleErrors).toEqual([]);
  // Prefetches aborted by an intentional page.goto are not failures.
  expect(d.failedRequests.filter((r) => !(r.includes("_rsc=") && r.includes("ERR_ABORTED")))).toEqual([]);
};

async function pick(page: Page, combobox: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: combobox }).click();
  await page.getByRole("option", { name: option }).click();
}

test.describe("operations screens", () => {
  test("overview shows figures derived from the API", async ({ page }) => {
    const d = watch(page);
    await login(page, "/overview");
    const figures = page.getByRole("region", { name: "Key figures" });
    await expect(figures.getByText("Revenue")).toBeVisible();
    await expect(figures.getByText("20%")).toBeVisible();
    await expect(page.getByLabel("Open attention needed")).toContainText("1");
    noProblems(d);
  });

  test("live floor shows server timers, status filter and list view", async ({ page }) => {
    const d = watch(page);
    await login(page, "/live-floor");
    const card = page.getByRole("group", { name: "Console 1" });
    await expect(card).toContainText("In session");
    await expect(card).toContainText("left of reserved time");
    await expect(page.getByRole("group", { name: "PC 2" })).toContainText("Needs attention");
    await page.goto("/live-floor?status=offline&view=list");
    await expect(page.getByRole("table", { name: "Stations" })).toContainText("Console 3");
    await expect(page.getByRole("table", { name: "Stations" })).not.toContainText("Console 1");
    noProblems(d);
  });

  test("bookings list filters through the URL and opens a booking", async ({ page }) => {
    const d = watch(page);
    await login(page, "/bookings");
    await expect(page.getByRole("table", { name: "Bookings" })).toBeVisible();
    await pick(page, "Status", "Cancelled");
    await expect(page).toHaveURL(/state=cancelled/);
    await expect(page.getByRole("table", { name: "Bookings" }).getByRole("row")).toHaveCount(2);
    await page.getByRole("button", { name: "Reset filters" }).click();
    await page.getByRole("link", { name: "Rohan Mehta" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: /Booking for Rohan Mehta/ })).toBeVisible();
    noProblems(d);
  });

  test("booking wizard creates a Razorpay booking with a 10 minute hold and no false confirmation", async ({ page }) => {
    const d = watch(page);
    await login(page, "/bookings/new");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Choose a customer" })).toBeVisible();
    await pick(page, "Customer", /Asha Kulkarni/);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await pick(page, "Station", /PC 3/);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByLabel("Number of players").fill("3");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("fits at most 1 players")).toBeVisible();
    await page.getByLabel("Number of players").fill("1");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await pick(page, "Game", "Tactical Squad");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click(); // no accessory
    await page.getByLabel("Duration (minutes)").fill("5");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("At least 15 minutes")).toBeVisible();
    await page.getByLabel("Duration (minutes)").fill("60");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("group", { name: "Itemized quote" })).toContainText("Total");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await pick(page, "Payment method", /Razorpay/);
    await page.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByRole("heading", { name: "Booking created" })).toBeVisible();
    await expect(page.getByTestId("hold-countdown")).toContainText(/(9:5\d|10:00)/);
    await expect(page.getByText("Pending payment")).toBeVisible();
    await expect(page.getByText("Confirmed", { exact: true })).toHaveCount(0);
    noProblems(d);
  });

  test("shift flow from booking detail requires full-duration slot and confirmation", async ({ page }) => {
    const d = watch(page);
    await login(page, "/bookings");
    await page.getByRole("link", { name: "Rohan Mehta" }).first().click();
    await page.getByRole("button", { name: "Shift", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Shift booking" });
    await dialog.getByRole("button", { name: "Find available slots" }).click();
    await dialog.getByRole("radio").last().check();
    await dialog.getByRole("button", { name: "Review shift" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Confirm shift" });
    await expect(confirm.getByRole("button", { name: "Shift booking" })).toBeDisabled();
    await confirm.getByLabel(/Reason/).fill("Customer asked for a later slot");
    await confirm.getByRole("button", { name: "Shift booking" }).click();
    await expect(page.getByText("Used (1 of 1)")).toBeVisible();
    await expect(page.getByText(/Shift UID shift-/).first()).toBeVisible();
    noProblems(d);
  });

  test("attention case can be resolved with an audited reason", async ({ page }) => {
    const d = watch(page);
    await login(page, "/attention");
    await expect(page.getByText("Allocation released", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Resolve" }).click();
    const dialog = page.getByRole("dialog", { name: "Resolve attention case" });
    await pick(page, "Action", /Mark no-show/);
    await dialog.getByRole("button", { name: "Resolve case" }).click();
    await expect(dialog.getByText(/reason of at least 3 characters/i)).toBeVisible();
    await dialog.getByLabel(/Reason/).fill("Customer never arrived");
    await dialog.getByRole("button", { name: "Resolve case" }).click();
    await expect(page.getByText("Nothing needs attention")).toBeVisible();
    noProblems(d);
  });

  test("sessions complete once", async ({ page }) => {
    const d = watch(page);
    await login(page, "/sessions");
    await page.getByRole("button", { name: "Complete", exact: true }).click();
    await page.getByRole("dialog", { name: "Complete session" }).getByRole("button", { name: "Complete session" }).click();
    await expect(page.getByText("No overtime charge applied")).toBeVisible();
    await expect(page.getByRole("button", { name: "Complete", exact: true })).toHaveCount(0);
    noProblems(d);
  });

  test("calendar ranges, event filters, kanban and gantt", async ({ page }) => {
    const d = watch(page);
    await login(page, "/calendar?range=month");
    await expect(page.getByRole("grid", { name: "Month calendar" })).toBeVisible();
    await page.getByRole("checkbox", { name: "Bookings" }).click();
    await expect(page).toHaveURL(/hide=booking/);
    await page.goto("/calendar?range=week&event=ev-bk-2");
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("button", { name: "Shift" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/calendar?view=kanban");
    await expect(page.getByRole("region", { name: "Today" })).toBeVisible();
    await page.getByRole("tab", { name: "By status" }).click();
    await expect(page.getByRole("region", { name: "Confirmed" })).toBeVisible();
    await page.goto("/calendar?view=gantt");
    await expect(page.getByRole("region", { name: "Station timeline" })).toBeVisible();
    noProblems(d);
  });

  test("gantt keyboard move opens a confirmed, validated shift", async ({ page }) => {
    const d = watch(page);
    await login(page, `/calendar?view=gantt&date=${seededBookingDate()}`);
    const bar = page.getByRole("button", { name: /Bookings: Rohan Mehta on Console 2/ });
    await bar.focus();
    await page.keyboard.press("Alt+ArrowRight");
    await page.keyboard.press("Alt+ArrowRight");
    await expect(page.getByText("Pending move of +30 minutes")).toBeVisible();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Shift booking" });
    await expect(dialog.getByText(/Requested start/)).toBeVisible();
    await dialog.getByRole("button", { name: "Review shift" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Confirm shift" });
    await confirm.getByLabel(/Reason/).fill("Moved by keyboard");
    await confirm.getByRole("button", { name: "Shift booking" }).click();
    await expect(page.getByText("Booking shifted")).toBeVisible();
    noProblems(d);
  });
});

test.describe("operations accessibility and responsiveness", () => {
  const ROUTES = ["/overview", "/live-floor", "/calendar", "/attention", "/bookings", "/bookings/bk-2", "/bookings/new", "/sessions"];
  for (const theme of ["light", "dark"] as const) {
    test(`no axe violations on operations screens (${theme})`, async ({ page }) => {
      await login(page, "/overview");
      await setTheme(page, theme);
      for (const route of ROUTES) {
        await page.goto(route);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await page.waitForLoadState("networkidle");
        const v = (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations;
        expect(v.map((x) => `${x.id}: ${x.nodes[0]?.html}`), route).toEqual([]);
      }
    });
  }

  for (const size of SIZES) {
    test(`screens fit ${size.name} width and capture evidence`, async ({ page }) => {
      await login(page, "/overview");
      await page.setViewportSize({ width: size.width, height: size.height });
      for (const route of [...ROUTES, "/calendar?view=kanban", "/calendar?view=gantt", "/calendar?range=month"]) {
        await page.goto(route);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await page.waitForLoadState("networkidle");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${route} horizontal overflow`).toBeLessThanOrEqual(1);
        for (const theme of ["light", "dark"] as const) {
          await setTheme(page, theme);
          await page.screenshot({ path: `e2e/screenshots/operations-${route.replace(/[^a-z0-9]+/gi, "_")}-${size.name}-${theme}.png` });
        }
      }
    });
  }
});
