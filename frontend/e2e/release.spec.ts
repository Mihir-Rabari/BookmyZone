import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { login, watch } from "./helpers";

/**
 * Cross-route release checks (FEAT-006). Runs against the e2e production build (mock adapter, see playwright.config.ts).
 * Evidence screenshots go to e2e/screenshots (git-ignored).
 */
const ROUTES = [
  "/overview", "/live-floor", "/calendar", "/attention", "/bookings", "/sessions", "/customers", "/memberships", "/loyalty",
  "/stations", "/station-types", "/games", "/accessories", "/inventory", "/maintenance",
  "/payments", "/refunds", "/expenses", "/daily-closing", "/reports",
  "/pricing", "/working-hours", "/settings", "/audit",
  "/bookings/new", "/bookings/bk-1", "/customers/c-1", "/memberships/cm-1",
];
const SIZES = [
  { name: "1440", width: 1440, height: 900 },
  { name: "820", width: 820, height: 1180 },
  { name: "390", width: 390, height: 844 },
];

async function settle(page: Page) {
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
  // Skeletons and busy regions must be gone before capture.
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 10_000 });
}

async function loginAt(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  // The persistent sidebar is hidden on narrow screens, so sign in wide, then resize.
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await page.setViewportSize({ width, height });
}

test.describe("every route, both themes, three widths", () => {
  test.describe.configure({ mode: "parallel", timeout: 600_000 });
  for (const size of SIZES) {
    for (const theme of ["light", "dark"] as const) {
      test(`${theme} ${size.name}px: no console errors, no failed requests, axe serious/critical clean`, async ({ page }) => {
        const d = watch(page);
        await loginAt(page, size.width, size.height);
        await page.evaluate((t) => localStorage.setItem("bmz-theme", t), theme);
        const violations: string[] = [];
        const overflow: string[] = [];
        for (const route of ROUTES) {
          await page.goto(route);
          await settle(page);
          await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^(?!.*dark)/);
          const slug = route.replace(/^\//, "").replace(/\//g, "-");
          await page.screenshot({ path: `e2e/screenshots/release-${slug}-${theme}-${size.name}.png`, fullPage: false });
          const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
          for (const v of results.violations.filter((x) => x.impact === "serious" || x.impact === "critical")) {
            violations.push(`${route}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
          }
          if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) overflow.push(route);
        }
        expect(violations, "axe serious/critical").toEqual([]);
        expect(overflow, "page-level horizontal overflow").toEqual([]);
        expect(d.consoleErrors, "console errors").toEqual([]);
        expect(d.failedRequests, "failed requests").toEqual([]);
      });
    }
  }
});

test.describe("keyboard", () => {
  test("tab order starts at the skip link, always lands on a visible focus ring, and never gets trapped", async ({ page }) => {
    await login(page);
    await page.goto("/customers");
    await settle(page);
    const seen: string[] = [];
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        // Next.js dev overlay host, absent from production builds.
        if (el.tagName === "NEXTJS-PORTAL") return { label: "dev-overlay", visible: true, ring: true };
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const ring = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== "none";
        return { label: el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 40) || el.tagName, visible: r.width > 0 && r.height > 0, ring };
      });
      expect(info, `tab ${i + 1} lost focus`).not.toBeNull();
      expect(info!.visible, `tab ${i + 1} (${info!.label}) is not visible`).toBe(true);
      expect(info!.ring, `tab ${i + 1} (${info!.label}) has no focus indicator`).toBe(true);
      seen.push(info!.label);
    }
    expect(seen[0]).toBe("Skip to main content");
    expect(new Set(seen).size).toBeGreaterThan(10);
  });

  test("dialog traps focus, closes on Escape and returns focus to its trigger", async ({ page }) => {
    await login(page);
    await page.goto("/customers");
    await settle(page);
    const trigger = page.getByRole("button", { name: "New customer" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "New customer" });
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `tab ${i + 1} escaped the dialog`).toBe(true);
    }
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Shift+Tab");
      expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `shift-tab ${i + 1} escaped the dialog`).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

test.describe("theme", () => {
  for (const theme of ["dark", "light"] as const) {
    test(`stored ${theme} preference is applied before first paint (no flash)`, async ({ page }) => {
      await page.addInitScript((t) => {
        localStorage.setItem("bmz-theme", t);
        const log: string[] = [];
        (window as unknown as { __themeLog: string[] }).__themeLog = log;
        const record = () => log.push(document.documentElement.classList.contains("dark") ? "dark" : "light");
        new MutationObserver((records) => {
          if (records.some((r) => r.target === document.documentElement)) record();
        }).observe(document, { attributes: true, subtree: true, attributeFilter: ["class", "data-theme"] });
        document.addEventListener("DOMContentLoaded", record);
      }, theme);
      await page.goto("/login");
      await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
      const log = await page.evaluate(() => (window as unknown as { __themeLog: string[] }).__themeLog);
      expect(log.length).toBeGreaterThan(0);
      expect(new Set(log), `theme sequence ${log.join(",")}`).toEqual(new Set([theme]));
    });
  }
});

test.describe("design token propagation", () => {
  test("changing a semantic token at runtime restyles components that use it", async ({ page }) => {
    await page.goto("/dev/showcase");
    await page.getByRole("heading", { name: "Component showcase" }).waitFor();
    const bg = () =>
      page.evaluate(() => {
        const btn = [...document.querySelectorAll("button")].find((b) => /bg-primary/.test(b.className));
        return btn ? getComputedStyle(btn).backgroundColor : null;
      });
    const before = await bg();
    expect(before).not.toBeNull();
    await page.evaluate(() => document.documentElement.style.setProperty("--c-primary", "#ff00ff"));
    // Buttons transition their colors, so poll until the new token value has propagated.
    await expect.poll(bg).toBe("rgb(255, 0, 255)");
    expect(before).not.toBe("rgb(255, 0, 255)");
  });
});

test.describe("session expiry", () => {
  test("a 401 on any request clears the session and returns to sign in with the page preserved", async ({ page }) => {
    await login(page);
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Customers", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();
    await page.evaluate(() => (window as unknown as { __bmzMock: { expireSession(): void } }).__bmzMock.expireSession());
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Bookings", exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  });
});

test.describe("duplicate submission", () => {
  test("double-clicking Create customer creates exactly one customer", async ({ page }) => {
    await login(page);
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Customers", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Customers" })).toBeVisible();
    await page.evaluate(() => (window as unknown as { __bmzMock: { setLatency(ms: number): void } }).__bmzMock.setLatency(400));
    const name = `Duplicate Click ${Date.now()}`;
    await page.getByRole("button", { name: "New customer" }).click();
    const dialog = page.getByRole("dialog", { name: "New customer" });
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("Phone").fill("9876543210");
    await dialog.getByRole("button", { name: "Create customer" }).dblclick();
    await expect(page).toHaveURL(/\/customers\/[^/]+$/);
    await page.evaluate(() => (window as unknown as { __bmzMock: { setLatency(ms: number): void } }).__bmzMock.setLatency(0));
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Customers", exact: true }).click();
    await page.getByRole("searchbox").or(page.getByLabel(/search/i)).first().fill(name);
    await expect(page.getByRole("link", { name })).toHaveCount(1);
  });
});
