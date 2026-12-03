import { expect, test } from "@playwright/test";
import { isBenignNavigationAbort } from "./helpers";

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
  test("still reports API calls, other failure kinds and non-GET requests", () => {
    expect(isBenignNavigationAbort("GET", `${base}/api/v1/venues/v/bookings`, ABORT, true)).toBe(false);
    expect(isBenignNavigationAbort("GET", `${base}/_next/static/chunks/a.js`, "net::ERR_CONNECTION_REFUSED", true)).toBe(false);
    expect(isBenignNavigationAbort("POST", `${base}/customers?_rsc=abc`, ABORT, true)).toBe(false);
  });
});
