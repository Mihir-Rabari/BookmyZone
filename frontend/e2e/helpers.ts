import { expect, type Page } from "@playwright/test";

/** Mock-only credentials (see src/lib/api/mock). Never valid against a real backend. */
export const CREDS = { email: "admin@bookmyzone.test", password: "demo-password", code: "123456" };

export interface Diagnostics {
  consoleErrors: string[];
  failedRequests: string[];
}

/**
 * A request failure is benign only when ALL of these hold (DECISIONS.md D-018):
 * 1. errorText is net::ERR_ABORTED (not a refused/reset/DNS failure),
 * 2. it is a GET for a Next.js static chunk or a `?_rsc=` route prefetch (never an API call),
 * 3. the test itself started a main-frame navigation (page.goto) that has not finished loading.
 * Cause: the sidebar `<Link>`s prefetch route payloads and chunks when they enter the viewport.
 * A full-document navigation unloads the page and the browser cancels whatever is in flight.
 * The app did nothing wrong, so these are noise. Anything else, including an abort while no
 * navigation is under way, is still reported.
 */
export function isBenignNavigationAbort(method: string, url: string, errorText: string | undefined, navigating: boolean): boolean {
  if (!navigating || method !== "GET" || errorText !== "net::ERR_ABORTED") return false;
  const u = new URL(url);
  return u.pathname.startsWith("/_next/static/") || u.searchParams.has("_rsc");
}

/** Collect console errors and failed/4xx-5xx requests so tests can assert none occurred. */
export function watch(page: Page): Diagnostics {
  const d: Diagnostics = { consoleErrors: [], failedRequests: [] };
  page.on("console", (m) => {
    if (m.type() === "error") d.consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => d.consoleErrors.push(`pageerror: ${e.message}`));
  let navigating = false;
  page.on("request", (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) navigating = true;
  });
  page.on("load", () => {
    navigating = false;
  });
  page.on("requestfailed", (r) => {
    const errorText = r.failure()?.errorText;
    if (isBenignNavigationAbort(r.method(), r.url(), errorText, navigating)) return;
    d.failedRequests.push(`${r.method()} ${r.url()} ${errorText}`);
  });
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
