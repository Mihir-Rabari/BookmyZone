import { expect, test } from "@playwright/test";
import { isBenignNavigationAbort, NAVIGATION_WINDOW_MS, trackNavigation, watch } from "./helpers";

const ABORT = "net::ERR_ABORTED";
const base = "http://localhost:3100";

test.describe("benign abort filter", () => {
  test("accepts chunk and route prefetch aborts during a test-caused navigation", () => {
    expect(isBenignNavigationAbort("GET", `${base}/_next/static/chunks/a.js`, ABORT, true)).toBe(true);
    expect(isBenignNavigationAbort("GET", `${base}/customers?_rsc=abc`, ABORT, true)).toBe(true);
  });
  test("still reports aborts when no navigation is under way", () => {
    expect(isBenignNavigationAbort("GET", `${base}/_next/static/chunks/a.js`, ABORT, false)).toBe(false);
  });
  test("still reports an API path even when it carries _rsc", () => {
    expect(isBenignNavigationAbort("GET", `${base}/api/v1/venues/v/bookings?_rsc=1`, ABORT, true)).toBe(false);
  });
  test("still reports API calls, other failure kinds and non-GET requests", () => {
    expect(isBenignNavigationAbort("GET", `${base}/api/v1/venues/v/bookings`, ABORT, true)).toBe(false);
    expect(isBenignNavigationAbort("GET", `${base}/_next/static/chunks/a.js`, "net::ERR_CONNECTION_REFUSED", true)).toBe(false);
    expect(isBenignNavigationAbort("POST", `${base}/customers?_rsc=abc`, ABORT, true)).toBe(false);
  });
});

// Wiring: which aborts are reported depends on the navigation tracker, not only on the predicate.
// These pages are served by route handlers on a fake origin, so they do not need the app server.
const ORIGIN = "http://wiring.test";
type Page = import("@playwright/test").Page;
interface Gate {
  /** Set while the /slow navigation request is held by the route handler. */
  releaseNavigation?: () => void;
  /** Resolves the held chunk request: it is aborted at that moment. */
  abortHeldChunk?: () => void;
}

async function serve(page: Page, gate: Gate) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/_next/static/chunks/held.js") {
      await new Promise<void>((resolve) => (gate.abortHeldChunk = resolve));
      return route.abort("aborted");
    }
    if (path.startsWith("/_next/static/")) return route.abort("aborted");
    if (path === "/slow") await new Promise<void>((resolve) => (gate.releaseNavigation = resolve));
    if (path === "/broken") return route.abort("connectionrefused");
    return route.fulfill({ contentType: "text/html", body: "<html><body>ok</body></html>" });
  });
}
const fetchChunk = (page: Page, name: string) => page.evaluate((n) => fetch(`/_next/static/chunks/${n}.js`).catch(() => "aborted"), name);
const chunkFailures = (d: { failedRequests: string[] }) => d.failedRequests.filter((f) => f.includes("/_next/static/"));

test.describe("benign abort filter wiring", () => {
  test("an abort during a pending navigation is ignored, the same abort outside one is reported", async ({ page }) => {
    const gate: Gate = {};
    await serve(page, gate);
    const d = watch(page);
    await page.goto(`${ORIGIN}/`);
    await fetchChunk(page, "a");
    expect(chunkFailures(d)).toHaveLength(1); // loaded, no navigation under way: reported
    d.failedRequests.length = 0;

    void page.evaluate(() => void fetch("/_next/static/chunks/held.js").catch(() => undefined));
    await expect.poll(() => gate.abortHeldChunk !== undefined).toBe(true);
    const nav = page.goto(`${ORIGIN}/slow`);
    await expect.poll(() => gate.releaseNavigation !== undefined).toBe(true);
    const failed = page.waitForEvent("requestfailed", (r) => r.url().endsWith("/held.js"));
    gate.abortHeldChunk!();
    await failed;
    gate.releaseNavigation!();
    await nav;
    expect(chunkFailures(d)).toEqual([]); // aborted while the navigation was pending: benign

    await fetchChunk(page, "b");
    expect(chunkFailures(d)).toHaveLength(1); // load fired: reported again
  });

  test("a navigation that fails does not leave the filter open", async ({ page }) => {
    const gate: Gate = {};
    await serve(page, gate);
    const navigating = trackNavigation(page);
    await page.goto(`${ORIGIN}/`);
    expect(navigating()).toBe(false);
    await page.goto(`${ORIGIN}/broken`).catch(() => undefined);
    expect(navigating()).toBe(false); // no load event fired for the failed navigation
  });

  test("the tracker closes after the navigation window even without load", async ({ page }) => {
    let clock = 1_000;
    const gate: Gate = {};
    await serve(page, gate);
    const navigating = trackNavigation(page, () => clock);
    await page.goto(`${ORIGIN}/`);
    const nav = page.goto(`${ORIGIN}/slow`);
    await expect.poll(() => gate.releaseNavigation !== undefined).toBe(true);
    expect(navigating()).toBe(true);
    clock += NAVIGATION_WINDOW_MS + 1;
    expect(navigating()).toBe(false);
    gate.releaseNavigation!();
    await nav;
  });
});
