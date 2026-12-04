import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, go, names, setTheme, signIn, test, type Theme } from "./support";

// Accessibility (axe, WCAG 2.1 AA tags) and responsive layout of the Round 3 screens, against the real backend data
// created by the earlier specs. Both themes; desktop, tablet and phone widths.
test.setTimeout(120_000);

const SCREENS: { path: string; title: string | RegExp; ready?: (p: Page) => Promise<void> }[] = [
  { path: "/settings", title: "Settings", ready: async (p) => { await expect(p.getByRole("region", { name: "Invoice settings" }).getByLabel("GSTIN")).toBeVisible(); await expect(p.getByRole("form", { name: "Reset an administrator password" })).toBeVisible(); } },
  { path: "/payments", title: "Payments", ready: async (p) => { await expect(p.getByRole("table", { name: "Payments" })).toBeVisible(); } },
  { path: "/dues", title: "Dues" },
  { path: "/attention", title: "Attention" },
  { path: "/memberships", title: /Memberships/ },
  { path: "/calendar", title: /Calendar/ },
];

const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`);

for (const theme of ["light", "dark"] as Theme[]) {
  test(`round 3 screens have no axe violations (${theme})`, async ({ page, diag }) => {
    await signIn(page, "owner");
    await setTheme(page, theme);
    for (const s of SCREENS) {
      await go(page, s.path, s.title);
      await s.ready?.(page);
      await diag.idle();
      expect(await violations(page), `${s.path} (${theme})`).toEqual([]);
    }
    // The customer dues tab with its collection form.
    const n = names(theme);
    await go(page, "/customers", "Customers");
    await page.getByLabel("Search").fill(n.customer);
    await page.getByRole("link", { name: n.customer }).first().click();
    await page.getByRole("tab", { name: "Dues" }).click();
    await expect(page.getByRole("tabpanel")).toBeVisible();
    await diag.idle();
    expect(await violations(page), `customer dues (${theme})`).toEqual([]);
  });
}

for (const [label, width, height] of [["tablet", 820, 1180], ["phone", 390, 844]] as const) {
  test(`round 3 screens fit a ${label} viewport without horizontal scrolling`, async ({ page, diag }) => {
    await signIn(page, "owner");
    await page.setViewportSize({ width, height });
    for (const s of SCREENS.filter((x) => x.path !== "/calendar")) {
      await go(page, s.path, s.title);
      await diag.idle();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${s.path} at ${width}px`).toBe(true);
    }
  });
}
