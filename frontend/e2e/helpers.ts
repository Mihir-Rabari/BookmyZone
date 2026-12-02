import { expect, type Page } from "@playwright/test";

/** Mock-only credentials (see src/lib/api/mock). Never valid against a real backend. */
export const CREDS = { email: "admin@bookmyzone.test", password: "demo-password", code: "123456" };

export interface Diagnostics {
  consoleErrors: string[];
  failedRequests: string[];
}

/** Collect console errors and failed/4xx-5xx requests so tests can assert none occurred. */
export function watch(page: Page): Diagnostics {
  const d: Diagnostics = { consoleErrors: [], failedRequests: [] };
  page.on("console", (m) => {
    if (m.type() === "error") d.consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => d.consoleErrors.push(`pageerror: ${e.message}`));
  page.on("requestfailed", (r) => d.failedRequests.push(`${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("/_next/webpack-hmr")) d.failedRequests.push(`${r.status()} ${r.url()}`);
  });
  return d;
}

export async function login(page: Page, next?: string): Promise<void> {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel("Email").fill(CREDS.email);
  await page.getByLabel("Password").fill(CREDS.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Authentication code").fill(CREDS.code);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
}

export async function setTheme(page: Page, theme: "light" | "dark" | "system"): Promise<void> {
  const label = { light: "Light theme", dark: "Dark theme", system: "System theme" }[theme];
  await page.getByRole("radio", { name: label }).first().click();
}
