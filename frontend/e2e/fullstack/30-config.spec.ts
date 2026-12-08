import { chooseKeepIfAsked, expect, go, names, pick, setTheme, shot, signIn, test, type Theme } from "./support";

test.setTimeout(90_000);

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

for (const theme of ["light", "dark"] as Theme[]) {
  const first = theme === "light";
  const n = names(theme);
  test.describe.serial(`configuration ${theme}`, () => {
    test(`pricing: validate, preview, publish, history (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/pricing", "Pricing");
      if (first) {
        // Prices are set per station in the grid; other durations and party sizes live in a collapsed block below it.
        await pick(page, "Prices for", n.s1);
        await page.getByLabel(`${n.s1} 1 player hour price`, { exact: true }).fill("200");
        await page.getByText("Advanced: other durations and party sizes").click();
        await page.getByRole("button", { name: "Add duration tariff" }).click();
        await page.getByLabel("Duration 1 (minutes)").fill("120");
        await page.getByLabel("Total price 1").fill("350");
        await page.getByRole("button", { name: "Add duration tariff" }).click();
        await page.getByLabel("Duration 2 (minutes)").fill("180");
        await page.getByLabel("Total price 2").fill("100");
        await expect(page.getByRole("alert").filter({ hasText: /cannot cost less than/ })).toBeVisible();
        await expect(page.getByRole("button", { name: "Preview impact" })).toBeDisabled();
        await page.getByLabel("Total price 2").fill("500");
        await page.getByRole("button", { name: "Add player price" }).click();
        await page.getByLabel("Players 1", { exact: true }).fill("4");
        await page.getByLabel("Player price duration 1 (minutes)").fill("120");
        // A larger party can never cost less than the normal (1 player) price for the same duration (350).
        await page.getByLabel("Player price total 1").fill("400");
      } else {
        await pick(page, "Prices for", n.s1);
        await page.getByLabel(`${n.s1} 1 player hour price`, { exact: true }).fill("220");
      }
      await page.getByRole("button", { name: "Preview impact" }).click();
      await expect(page.getByTestId("impact-preview")).toBeVisible();
      await diag.idle();
      await shot(page, "config-pricing", theme);
      await chooseKeepIfAsked(page);
      await page.getByRole("button", { name: /Publish version \d+/ }).click();
      await expect(page.getByText(/Version \d+ published/)).toBeVisible();
      await page.getByText("Version history").click();
      await expect(page.getByRole("list", { name: "Published versions" })).toContainText(/Version \d+ \(current\)/);
    });

    test(`working hours: open every day, overnight and overlap validation, holiday, closure (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/working-hours", "Working Hours");
      if (first) {
        // Overnight windows of 23 h 59 min every day, opening 3 hours before this run started (venue time, Asia/Kolkata). A booking must
        // fit in one window, so there is a one minute gap each day; placing it 3 hours before the run keeps every booking of the run
        // (now, the same time on later days, now + 26 h) clear of it. Fixed windows (00:00 to 23:59, then 04:01 to 04:00) failed runs
        // that happened to start late in the evening or after midnight.
        const ist = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(11, 16);
        const opens = ist(Date.now() - 3 * 3_600_000);
        const closes = ist(Date.now() - 3 * 3_600_000 - 60_000);
        for (const day of DAYS) {
          const cap = day[0]!.toUpperCase() + day.slice(1);
          const closed = page.getByLabel(`${cap} closed`);
          if ((await closed.getAttribute("aria-checked")) === "true" || (await closed.isChecked().catch(() => false))) await closed.click();
          await page.getByLabel(`${cap} window 1 opens`).fill(opens);
          await page.getByLabel(`${cap} window 1 closes`).fill(closes);
        }
        await page.getByRole("button", { name: "Add monday window" }).click();
        await page.getByLabel("Monday window 2 opens").fill("12:00");
        await page.getByLabel("Monday window 2 closes").fill("14:00");
        await expect(page.getByText("Opening windows must not overlap").first()).toBeVisible();
        await page.getByRole("button", { name: "Remove monday window 2" }).click();
        await expect(page.getByText("Opening windows must not overlap")).toHaveCount(0);
      }
      await page.getByRole("button", { name: "Add holiday" }).click();
      const h = first ? 1 : 2; // the light run already published one holiday
      await page.getByLabel(`Holiday ${h} date`).fill(first ? "2030-01-26" : "2030-08-15");
      await page.getByLabel(`Holiday ${h} name`).fill(first ? "Republic Day" : "Independence Day");
      await page.getByRole("button", { name: "Add closure" }).click();
      await page.getByLabel(`Closure ${first ? 1 : 2} from`).fill(first ? "2030-02-10" : "2030-09-10");
      await page.getByLabel(`Closure ${first ? 1 : 2} to`).fill(first ? "2030-02-01" : "2030-09-12");
      await page.getByLabel(`Closure ${first ? 1 : 2} reason`).fill("Renovation");
      if (first) {
        await expect(page.getByText("The end date cannot be before the start date")).toBeVisible();
        await page.getByLabel("Closure 1 to").fill("2030-02-12");
      }
      await page.getByRole("button", { name: "Preview impact" }).click();
      await expect(page.getByTestId("impact-preview")).toBeVisible();
      await diag.idle();
      await shot(page, "config-working-hours", theme);
      await chooseKeepIfAsked(page);
      await page.getByRole("button", { name: /Publish version \d+/ }).click();
      await expect(page.getByText(/Version \d+ published/)).toBeVisible();
    });

    test(`settings: policies, invoice settings, status, authenticator (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/settings", "Settings");
      const grace = page.getByLabel(/Show-up grace/);
      await grace.fill("-1");
      await expect(page.getByText(/Enter whole minutes from 0 to 240/)).toBeVisible();
      await grace.fill(first ? "11" : "12");
      await page.getByRole("button", { name: "Preview impact" }).click();
      await expect(page.getByTestId("impact-preview")).toBeVisible();
      await diag.idle();
      await chooseKeepIfAsked(page);
      await page.getByRole("button", { name: /Publish version \d+/ }).click();
      await expect(page.getByText(/Version \d+ published/)).toBeVisible();
      await expect(page.getByLabel(/Show-up grace/)).toHaveValue(first ? "11" : "12");
      await expect(page.getByText("Authenticator app is on")).toBeVisible();
      await shot(page, "config-settings", theme);
    });
  });
}

test("pricing page: grid price persists after publish (real backend)", async ({ page, diag }) => {
  await signIn(page, "owner");
  await go(page, "/pricing", "Pricing");
  const station = names("light").s1;
  await pick(page, "Prices for", station);
  await page.getByLabel(`${station} 3 players hour price`, { exact: true }).fill("450");
  await page.getByLabel(`${station} 3 players 30 minute price`, { exact: true }).fill("260");
  await page.getByRole("button", { name: "Preview impact" }).click();
  await expect(page.getByTestId("impact-preview")).toBeVisible();
  await chooseKeepIfAsked(page);
  await page.getByRole("button", { name: /Publish version \d+/ }).click();
  await expect(page.getByText(/Version \d+ published/)).toBeVisible();
  await diag.idle();
  await page.reload();
  await pick(page, "Prices for", station);
  await expect(page.getByLabel(`${station} 3 players hour price`, { exact: true })).toHaveValue("450.00");
  await expect(page.getByLabel(`${station} 3 players 30 minute price`, { exact: true })).toHaveValue("260.00");
});
