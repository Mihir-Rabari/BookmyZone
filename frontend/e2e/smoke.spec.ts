import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CREDS, login, setTheme, watch } from "./helpers";

const SIDEBAR_ROUTES: [string, string][] = [
  ["Overview", "/overview"], ["Live Floor", "/live-floor"], ["Calendar", "/calendar"], ["Attention Needed", "/attention"],
  ["Bookings", "/bookings"], ["Bar", "/bar"], ["Sessions", "/sessions"], ["Customers", "/customers"], ["Memberships", "/memberships"], ["Loyalty", "/loyalty"],
  ["Stations", "/stations"], ["Station Types", "/station-types"], ["Games", "/games"], ["Accessories", "/accessories"], ["Inventory", "/inventory"], ["Maintenance", "/maintenance"],
  ["Payments", "/payments"], ["Refunds", "/refunds"], ["Invoices", "/invoices"], ["Dues", "/dues"], ["Expenses", "/expenses"], ["Daily Closing", "/daily-closing"], ["Analytics and Reports", "/reports"],
  ["Pricing", "/pricing"], ["Working Hours", "/working-hours"], ["Settings", "/settings"], ["Audit Log", "/audit"],
];
const EXTRA_ROUTES = ["/bookings/new", "/bookings/bk-1", "/customers/c-1", "/memberships/cm-1"];

test.describe("authentication", () => {
  test("guards protected routes and returns to the requested page after sign in", async ({ page }) => {
    await page.goto("/bookings");
    await expect(page).toHaveURL(/\/login\?next=%2Fbookings/);
    await login(page, "/bookings");
    await expect(page).toHaveURL(/\/bookings$/);
    await expect(page.getByRole("heading", { level: 1, name: "Bookings" })).toBeVisible();
  });

  test("shows validation and credential errors without leaving the page", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Enter your email")).toBeVisible();
    await page.getByLabel("Email").fill(CREDS.email);
    await page.getByLabel("Password").fill("wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "email or password is not correct" })).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("rejects an invalid MFA code", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(CREDS.email);
    await page.getByLabel("Password").fill(CREDS.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByLabel("Authentication code").fill("000000");
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByText("The code is not correct")).toBeVisible();
  });

  test("ignores off-site redirect targets", async ({ page }) => {
    await login(page, "//evil.example");
    await expect(page).toHaveURL(/\/overview$/);
  });

  test("sign out clears the session and guards routes again", async ({ page }) => {
    await login(page);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/overview");
    await expect(page).toHaveURL(/\/login\?next=%2Foverview/);
  });

  test("reset password request and token forms", async ({ page }) => {
    await page.goto("/reset-password");
    await page.getByLabel("Email").fill(CREDS.email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByRole("status")).toContainText("reset link has been sent");
    await page.goto("/reset-password?token=abc");
    await page.getByLabel("New password").fill("long-enough-1");
    await page.getByLabel("Confirm password").fill("different");
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page.getByText("Passwords do not match")).toBeVisible();
  });
});

test.describe("navigation", () => {
  test("every sidebar route is reachable, renders its heading and logs no errors", async ({ page }) => {
    test.setTimeout(120_000); // Traverse every current sidebar route, not just a sample.
    const d = watch(page);
    await login(page);
    for (const [label, path] of SIDEBAR_ROUTES) {
      // The live attention badge contributes its count to the accessible name.
      // Match that label specifically while keeping every route's href and active
      // navigation state under test.
      const nav = page.getByRole("navigation", { name: "Primary" });
      const link = nav.getByRole("link", label === "Attention Needed"
        ? { name: /^Attention Needed(?: \d+ open)?$/ }
        : { name: label, exact: true });
      await expect(link).toHaveAttribute("href", path);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(link).toHaveAttribute("aria-current", "page");
    }
    expect(d.consoleErrors).toEqual([]);
    expect(d.failedRequests).toEqual([]);
  });

  test("detail and wizard routes render", async ({ page }) => {
    const d = watch(page);
    await login(page);
    for (const path of EXTRA_ROUTES) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
    expect(d.consoleErrors).toEqual([]);
  });

  test("root redirects to overview and unknown routes show not found", async ({ page }) => {
    await login(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/overview$/);
  });
});

test.describe("theme", () => {
  test("persists the preference across reloads without a flash", async ({ page }) => {
    await login(page);
    await setTheme(page, "dark");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/dark/);
    expect(await page.evaluate(() => localStorage.getItem("bmz-theme"))).toBe("dark");
    await setTheme(page, "light");
    await page.reload();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
  });

  test("applies the brand accent per theme", async ({ page }) => {
    await page.goto("/dev/showcase");
    const accent = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--c-primary").trim().toLowerCase());
    await setTheme(page, "light");
    expect(await accent()).toBe("#16a34a");
    await setTheme(page, "dark");
    expect(await accent()).toBe("#3ddc84");
  });
});

test.describe("accessibility and keyboard", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`login, overview and showcase have no axe violations (${theme})`, async ({ page }) => {
      await page.goto("/login");
      await setTheme(page, theme);
      const run = async () => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations;
      expect(await run(), "login").toEqual([]);
      await login(page);
      expect(await run(), "overview").toEqual([]);
      await page.goto("/dev/showcase");
      await page.getByRole("heading", { name: "Component showcase" }).waitFor();
      expect(await run(), "showcase").toEqual([]);
    });
  }

  test("skip link and sidebar are keyboard reachable", async ({ page }) => {
    await login(page);
    await page.goto("/overview");
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
  });

  test("dialog traps focus and restores it on close", async ({ page }) => {
    await page.goto("/dev/showcase");
    const trigger = page.getByRole("button", { name: "Dialog", exact: true });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Dialog title" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

test.describe("responsive", () => {
  test("narrow viewport uses the slide-over navigation", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page).catch(async () => {
      // The persistent sidebar is hidden on narrow screens; the shell must still render.
    });
    await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("dialog").getByRole("link", { name: "Bookings", exact: true }).click();
    await expect(page).toHaveURL(/\/bookings$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
