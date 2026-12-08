import { expect, test, type Page } from "@playwright/test";
import { CREDS, login, watch, settledAxe } from "./helpers";

test.setTimeout(120_000);

async function pick(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}
async function nav(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}
const localInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

test.describe("resources", () => {
  test("stations: create, validate, edit, archive impact, restore", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Stations");
    const table = page.getByRole("table", { name: "Station list" });
    await expect(table).toContainText("Console 1");

    await page.getByRole("button", { name: "New station" }).click();
    await page.getByRole("button", { name: "Create station" }).click();
    await expect(page.getByText("Name is required")).toBeVisible();
    await page.getByLabel("Name").fill("PC 9");
    await pick(page, /Station type/, "Gaming PC");
    await page.getByLabel(/Player capacity/).fill("1");
    // A new station is priced in the same dialog, so it is never created without a price.
    await page.getByRole("button", { name: "Create station" }).click();
    await expect(page.getByText("Enter the price for one hour")).toBeVisible();
    await page.getByLabel("Price per hour").fill("100");
    await page.getByRole("button", { name: "Create station" }).click();
    await expect(table).toContainText("PC 9");

    await page.getByRole("button", { name: "Edit PC 9" }).click();
    await page.getByLabel("Name").fill("PC 9 Pro");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(table).toContainText("PC 9 Pro");

    // a station with a live booking cannot be archived
    await page.getByRole("button", { name: "Archive Console 1" }).click();
    await expect(page.getByText("This cannot be archived yet")).toBeVisible();
    await expect(page.getByRole("button", { name: "Archive station" })).toBeDisabled();
    await page.getByRole("button", { name: "Cancel" }).click();

    // an idle station can, and can be restored
    await page.getByRole("button", { name: "Archive PC 9 Pro" }).click();
    await expect(page.getByTestId("archive-impact")).toContainText("No upcoming bookings");
    await page.getByRole("button", { name: "Archive station" }).click();
    await expect(table).not.toContainText("PC 9 Pro");
    await pick(page, "Status", "Archived");
    await expect(table).toContainText("PC 9 Pro");
    await page.getByRole("button", { name: "Restore PC 9 Pro" }).click();
    await pick(page, "Status", "Active");
    await expect(table).toContainText("PC 9 Pro");
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("station types, games and accessories", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Station Types");
    await page.getByRole("button", { name: "Archive Gaming PC" }).click();
    await expect(page.getByText(/active stations use this type/)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    await nav(page, "Games");
    await page.getByRole("button", { name: "New game" }).click();
    await page.getByLabel("Name").fill("Space Duel");
    await page.getByRole("button", { name: "Create game" }).click();
    await expect(page.getByText("Pick at least one station type or station", { exact: true })).toBeVisible();
    await page.getByLabel("Gaming PC", { exact: true }).check();
    // Games are priced in the dialog too (an add-on by default, so the hour price is needed).
    await page.getByLabel("Price per hour").fill("50");
    await page.getByRole("button", { name: "Create game" }).click();
    await expect(page.getByRole("table", { name: "Game list" })).toContainText("Space Duel");

    await nav(page, "Accessories");
    await page.getByRole("button", { name: "New accessory" }).click();
    await page.getByLabel("Name").fill("VR headset");
    await page.getByLabel(/Total stock/).fill("-1");
    await page.getByRole("button", { name: "Create accessory" }).click();
    await expect(page.getByText("Must be at least 0")).toBeVisible();
    await page.getByLabel(/Total stock/).fill("4");
    await pick(page, /Pricing mode/, "Own price: charged at its own price");
    // An accessory needs the stations it fits and a price (hour price required, 30 minute price optional).
    await page.getByRole("button", { name: "Create accessory" }).click();
    await expect(page.getByText("Pick at least one station type or station", { exact: true })).toBeVisible();
    await expect(page.getByText("Enter the price for one hour")).toBeVisible();
    await page.getByLabel("Gaming PC", { exact: true }).check();
    await page.getByLabel("Price per hour").fill("80");
    await page.getByRole("button", { name: "Create accessory" }).click();
    await expect(page.getByRole("table", { name: "Accessory list" })).toContainText("VR headset");
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("inventory and maintenance with conflict preview", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Inventory");
    await expect(page.getByRole("table", { name: "Stock for the selected interval" })).toContainText("Extra controller");
    await page.getByLabel("To", { exact: true }).fill("2000-01-01T00:00");
    await expect(page.getByText("The end must be after the start")).toBeVisible();
    await page.getByRole("tab", { name: "Assets" }).click();
    await expect(page.getByRole("table", { name: "Assets" })).toContainText("Console unit A");
    await page.getByRole("button", { name: "New asset" }).click();
    await page.getByLabel("Name").fill("Headset 1");
    await pick(page, /Category/, "Peripherals");
    await pick(page, /Condition/, "Good");
    await page.getByLabel("Serial number").fill("SN-2001");
    await page.getByRole("button", { name: "Create asset" }).click();
    await expect(page.getByRole("table", { name: "Assets" })).toContainText("SN-2001");

    await nav(page, "Maintenance");
    await page.getByRole("button", { name: "New maintenance window" }).click();
    const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
    await page.getByLabel("Name").fill("Controller check");
    await pick(page, /Station/, "Console 2");
    await page.getByLabel("Starts").fill(localInput(new Date(hour.getTime() + 110 * 60_000)));
    await page.getByLabel("Ends").fill(localInput(new Date(hour.getTime() + 200 * 60_000)));
    await expect(page.getByTestId("maintenance-conflicts")).toContainText(/booking.* overlap/);
    await page.getByRole("button", { name: "Create maintenance window" }).click();
    await expect(page.getByText(/overlap.*this interval/).first()).toBeVisible();
    await page.getByLabel("Starts").fill(localInput(new Date(hour.getTime() + 600 * 60_000)));
    await page.getByLabel("Ends").fill(localInput(new Date(hour.getTime() + 660 * 60_000)));
    await expect(page.getByTestId("maintenance-conflicts")).toContainText("No bookings overlap");
    await page.getByRole("button", { name: "Create maintenance window" }).click();
    await expect(page.getByRole("table", { name: "Maintenance window list" })).toContainText("Controller check");
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });
});

test.describe("configuration", () => {
  test("pricing: monotonic validation, preview, resolution, publish, history", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Pricing");
    // Other durations and party sizes live in a collapsed "Advanced" block under the price grid.
    await page.getByText("Advanced: other durations and party sizes").click();
    await page.getByRole("button", { name: "Add duration tariff" }).click();
    await page.getByLabel("Duration 1 (minutes)").fill("60");
    await page.getByLabel("Total price 1").fill("200");
    await page.getByRole("button", { name: "Add duration tariff" }).click();
    await page.getByLabel("Duration 2 (minutes)").fill("120");
    await page.getByLabel("Total price 2").fill("100");
    await expect(page.getByText(/cannot cost less than 60 minutes/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Preview impact" })).toBeDisabled();
    await page.getByLabel("Total price 2").fill("350");
    await page.getByRole("button", { name: "Add player price" }).click();
    await page.getByLabel("Players 1", { exact: true }).fill("4");
    await page.getByLabel("Player price duration 1 (minutes)").fill("120");
    // A larger party can never cost less than the normal (1 player) price for the same duration.
    await page.getByLabel("Player price total 1").fill("300");
    await expect(page.getByText("4 players cannot cost less than 1 player (the normal price) for 120 minutes")).toBeVisible();
    await page.getByLabel("Player price total 1").fill("400");
    await expect(page.getByText(/\d players cannot cost less/)).toHaveCount(0);
    await pick(page, "Quote players", "2 players");
    await pick(page, "Quote duration", "120 minutes");
    await expect(page.getByTestId("quote-preview")).toContainText("350.00");
    await pick(page, "Quote players", "4 players");
    await expect(page.getByTestId("quote-preview")).toContainText("400.00");

    await page.getByLabel("Effective from").fill("2020-01-01T10:00");
    await page.getByRole("button", { name: "Preview impact" }).click();
    await expect(page.getByTestId("impact-preview")).toContainText("effectiveAt: must not be in the past");
    await page.getByLabel("Effective from").fill("");
    await page.getByRole("button", { name: "Preview impact" }).click();
    await expect(page.getByTestId("impact-preview")).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish version 2" })).toBeDisabled();
    await pick(page, /How should affected bookings/, /Keep affected bookings/);
    await page.getByRole("button", { name: "Publish version 2" }).click();
    await expect(page.getByText("Version 2 published")).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish version 3" })).toBeDisabled();
    await page.getByText("Version history").click();
    await expect(page.getByRole("list", { name: "Published versions" })).toContainText("Version 2 (current)");
    await expect(page.getByRole("list", { name: "Published versions" })).toContainText("Version 1");
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("working hours: overnight, holiday, closure validation, publish", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Working Hours");
    await page.getByLabel("Tuesday closed").click();
    await page.getByLabel("Tuesday window 1 opens").fill("18:00");
    await page.getByLabel("Tuesday window 1 closes").fill("02:00");
    await expect(page.getByText("Closes next day")).toBeVisible();
    await page.getByRole("button", { name: "Add monday window" }).click();
    await page.getByLabel("Monday window 2 opens").fill("12:00");
    await page.getByLabel("Monday window 2 closes").fill("14:00");
    await expect(page.getByText("Opening windows must not overlap")).toBeVisible();
    await page.getByRole("button", { name: "Remove monday window 2" }).click();
    await expect(page.getByText("Opening windows must not overlap")).toHaveCount(0);
    await page.getByRole("button", { name: "Add holiday" }).click();
    await page.getByLabel("Holiday 1 date").fill("2030-01-26");
    await page.getByLabel("Holiday 1 name").fill("Republic Day");
    await page.getByRole("button", { name: "Add closure" }).click();
    await page.getByLabel("Closure 1 from").fill("2030-02-10");
    await page.getByLabel("Closure 1 to").fill("2030-02-01");
    await page.getByLabel("Closure 1 reason").fill("Renovation");
    await expect(page.getByText("The end date cannot be before the start date")).toBeVisible();
    await page.getByLabel("Closure 1 to").fill("2030-02-12");
    await page.getByRole("button", { name: "Preview impact" }).click();
    await expect(page.getByTestId("impact-preview")).toBeVisible();
    await pick(page, /How should affected bookings/, /Keep affected bookings/);
    await page.getByRole("button", { name: "Publish version 2" }).click();
    await expect(page.getByText("Version 2 published")).toBeVisible();
    await expect(page.getByLabel("Holiday 1 name")).toHaveValue("Republic Day");
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("settings: zero grace, fee type, status, theme, MFA", async ({ page }) => {
    const d = watch(page);
    await login(page);
    await nav(page, "Settings");
    const grace = page.getByLabel(/Show-up grace/);
    await grace.fill("-1");
    await expect(page.getByText(/Enter whole minutes from 0 to 240/)).toBeVisible();
    await grace.fill("0");
    const retention = page.getByLabel(/Backup retention/);
    await expect(retention).toHaveValue("30");
    await retention.fill("0");
    await expect(page.getByText(/Enter whole days from 1 to/)).toBeVisible();
    await retention.fill("30");
    await pick(page, "Fee type", "Fixed amount");
    await expect(page.getByLabel(/Fixed fee amount/)).toBeVisible();
    await expect(page.getByLabel(/Fee percentage/)).toHaveCount(0);
    await page.getByLabel(/Fixed fee amount/).fill("50");
    await page.getByRole("button", { name: "Preview impact" }).click();
    await expect(page.getByTestId("impact-preview")).toBeVisible();
    await pick(page, /How should affected bookings/, /Keep affected bookings/);
    await page.getByRole("button", { name: "Publish version 2" }).click();
    await expect(page.getByText("Version 2 published")).toBeVisible();
    await expect(page.getByLabel(/Show-up grace/)).toHaveValue("0");
    await expect(page.getByText("hold-expiry")).toBeVisible();
    await expect(page.getByText(/Last backup/)).toBeVisible();
    await expect(page.getByText("Authenticator app is on")).toBeVisible();
    await page.getByLabel(/Administrator user id/).fill("00000000-0000-4000-8000-0000000000a2");
    await page.getByLabel(/^Reason/).fill("Forgot password");
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByTestId("temporary-password")).toHaveText("Temp-Pass-4821-xK");
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });
});

test.describe("accessibility and responsive evidence", () => {
  const SCREENS: [string, string][] = [
    ["Stations", "stations"], ["Station Types", "station-types"], ["Games", "games"], ["Accessories", "accessories"],
    ["Inventory", "inventory"], ["Maintenance", "maintenance"], ["Pricing", "pricing"], ["Working Hours", "working-hours"], ["Settings", "settings"],
  ];
  for (const [theme, width, height] of [["light", 1440, 900], ["dark", 820, 1180], ["light", 390, 844]] as const) {
    test(`axe and screenshots ${theme} ${width}`, async ({ page }) => {
      const d = watch(page);
      await page.setViewportSize({ width, height });
      await page.goto("/login");
      await page.getByLabel("Email").fill(CREDS.email);
      await page.getByLabel("Password").fill(CREDS.password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByLabel("Authentication code").fill(CREDS.code);
      await page.getByRole("button", { name: "Verify" }).click();
      await expect(page.getByRole("main")).toBeVisible();
      await page.evaluate((t) => localStorage.setItem("bmz-theme", t), theme);
      for (const [title, slug] of SCREENS) {
                await page.goto(`/${slug}`);
        await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
        await expect(page.locator("[data-state=loading]")).toHaveCount(0);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${slug} horizontal overflow`).toBeLessThanOrEqual(1);
        const results = await (await settledAxe(page)).withTags(["wcag2a", "wcag2aa"]).analyze();
        expect(results.violations.map((v) => `${slug}: ${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
        await page.screenshot({ path: `e2e/screenshots/resources-${slug}-${width}-${theme}.png`, fullPage: true });
      }
      expect(d.consoleErrors).toEqual([]);
    });
  }
});
