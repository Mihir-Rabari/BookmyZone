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
 * 2. it is a GET for a Next.js static chunk or a `?_rsc=` route prefetch, and the path is not under `/api/`,
 * 3. the test itself started a main-frame navigation (page.goto) that has not finished loading.
 * Cause: the sidebar `<Link>`s prefetch route payloads and chunks when they enter the viewport.
 * A full-document navigation unloads the page and the browser cancels whatever is in flight.
 * The app did nothing wrong, so these are noise. Anything else, including an abort while no
 * navigation is under way, is still reported.
 */
export function isBenignNavigationAbort(method: string, url: string, errorText: string | undefined, navigating: boolean): boolean {
  if (!navigating || method !== "GET" || errorText !== "net::ERR_ABORTED") return false;
  const u = new URL(url);
  if (u.pathname.startsWith("/api/")) return false;
  return u.pathname.startsWith("/_next/static/") || u.searchParams.has("_rsc");
}

/** A navigation that never reaches `load` stops counting as "under way" after this long. */
export const NAVIGATION_WINDOW_MS = 15_000;

/**
 * Tracks whether a test-caused main-frame navigation is under way. It starts on a main-frame navigation
 * request and ends on `load`, on the failure of that navigation request (superseded, aborted, refused),
 * or after NAVIGATION_WINDOW_MS, so a navigation that never fires `load` cannot hide later aborts.
 */
export function trackNavigation(page: Page, now: () => number = Date.now): () => boolean {
  let startedAt: number | null = null;
  page.on("request", (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) startedAt = now();
  });
  page.on("load", () => {
    startedAt = null;
  });
  page.on("requestfailed", (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) startedAt = null;
  });
  return () => startedAt !== null && now() - startedAt <= NAVIGATION_WINDOW_MS;
}

/** Collect console errors and failed/4xx-5xx requests so tests can assert none occurred. */
export function watch(page: Page): Diagnostics {
  const d: Diagnostics = { consoleErrors: [], failedRequests: [] };
  page.on("console", (m) => {
    if (m.type() === "error") d.consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => d.consoleErrors.push(`pageerror: ${e.message}`));
  const navigating = trackNavigation(page);
  page.on("requestfailed", (r) => {
    const errorText = r.failure()?.errorText;
    if (isBenignNavigationAbort(r.method(), r.url(), errorText, navigating())) return;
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

/** Wizard step 1: find a customer by name and pick the first match. Leaves the page on step 2. */
export async function pickCustomer(page: Page, name: string): Promise<void> {
  await page.getByLabel(/Find customer/).fill(name);
  await page.getByRole("list", { name: "Customers" }).getByRole("button", { name: new RegExp(name) }).click();
  await expect(page.getByRole("radiogroup", { name: "Station" })).toBeVisible();
  await expect(page.getByText("Customer:", { exact: false }).filter({ hasText: name })).toBeVisible();
}

/** One-tap choices in the current booking wizard. */
export async function pickBookingChoice(page: Page, group: string, name: string | RegExp): Promise<void> {
  const choice = page.getByRole("radiogroup", { name: group }).getByRole("radio", { name });
  await choice.click();
  await expect(choice).toHaveAttribute("aria-checked", "true");
}

/** Move the booking two days ahead in the venue timezone (no live-session start). */
export async function selectAdvanceStart(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Change start time" }).click();
  const date = new Date(Date.now() + 2 * 86_400_000);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).map(({ type, value }) => [type, value]));
  await page.getByLabel(/^Start/).fill(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`);
  await expect(page.getByRole("button", { name: "Book", exact: true })).toBeVisible();
}

/** The seeded session has an unpaid bar tab. Pay it before completing the session. */
export async function settleBarBeforeCompletion(page: Page): Promise<void> {
  const completion = page.getByRole("dialog", { name: "Complete session" });
  await expect(completion.getByTestId("bar-due")).toBeVisible();
  await expect(completion.getByRole("button", { name: "Complete session" })).toBeDisabled();
  await completion.getByRole("button", { name: "Mark bar tab paid" }).click();
  const settle = page.getByRole("dialog", { name: "Mark bar tab paid" });
  await expect(settle.getByLabel("Amount received (₹)")).toHaveValue("130");
  await settle.getByRole("button", { name: "Mark paid" }).click();
  await expect(settle).not.toBeVisible();
  await expect(completion.getByTestId("bar-due")).toHaveCount(0);
  await expect(completion.getByRole("button", { name: "Complete session" })).toBeEnabled();
  await completion.getByRole("button", { name: "Complete session" }).click();
}
