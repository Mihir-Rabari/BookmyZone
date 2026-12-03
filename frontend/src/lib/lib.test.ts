import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatDuration, formatMoney, formatTimer, money } from "./formatting";
import { can } from "./permissions";
import { ADMIN_ROUTES, EXTRA_ROUTES, findRoute, groupedRoutes } from "./routes";
import { safeNext } from "./auth/safe-next";
import { queryKeys } from "./query/keys";

describe("formatting", () => {
  it("formats minor-unit money without float drift", () => {
    expect(formatMoney(money("123456789012345678"))).toContain("1,23,45,67,89,01,23,456.78");
    expect(formatMoney(money(-250))).toBe("-₹2.50");
    expect(formatMoney(money(0))).toBe("₹0.00");
  });
  it("formats durations and timers", () => {
    expect(formatDuration(90)).toBe("1 h 30 min");
    expect(formatDuration(120)).toBe("2 h");
    expect(formatDuration(45)).toBe("45 min");
    expect(formatTimer(3725)).toBe("1:02:05");
    expect(formatTimer(65)).toBe("1:05");
    expect(formatTimer(-4)).toBe("0:00");
  });
});

describe("permissions", () => {
  it("grants by role and treats undefined permission as open", () => {
    expect(can("owner", "audit.view")).toBe(true);
    expect(can("manager", "finance.view")).toBe(true);
    expect(can("manager", "config.manage")).toBe(false);
    expect(can("manager", undefined)).toBe(true);
    // U-12: the staff/operator role no longer exists.
    expect(can("operator" as never, "operations.manage")).toBe(false);
    expect(can(undefined, "audit.view")).toBe(false);
  });
});

describe("safeNext", () => {
  it("allows only same-origin relative paths", () => {
    expect(safeNext("/bookings?x=1")).toBe("/bookings?x=1");
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil", "javascript:1", null, "/login", "/mfa?next=/"]) {
      expect(safeNext(bad)).toBe("/overview");
    }
  });
});

describe("query keys", () => {
  it("scope every venue key under ['venue', venueId]", () => {
    const k = queryKeys.venue("v1");
    for (const key of [k.bookings.list({}), k.resource("stations").list(), k.liveFloor(), k.calendar({}), k.customer("c").ledger(), k.payments.list(), k.config("pricing"), k.audit(), k.dailyClosing("2026-01-01")]) {
      expect(key.slice(0, 2)).toEqual(["venue", "v1"]);
    }
    expect(queryKeys.venue("v1").all).not.toEqual(queryKeys.venue("v2").all);
  });
});

describe("routes", () => {
  const appDir = resolve(__dirname, "../app/(admin)");
  it("registers 26 sidebar routes in the five groups", () => {
    expect(ADMIN_ROUTES).toHaveLength(26);
    expect(groupedRoutes().map((g) => g.group)).toEqual(["workspace", "operations", "resources", "finance", "config"]);
  });
  it("has a page file for all 30 protected routes", () => {
    const all = [...ADMIN_ROUTES.map((r) => r.path), ...EXTRA_ROUTES];
    expect(all).toHaveLength(30);
    for (const p of all) {
      expect(existsSync(resolve(appDir, p.slice(1), "page.tsx")), p).toBe(true);
    }
  });
  it("finds routes by nested path", () => {
    expect(findRoute("/bookings/abc")?.title).toBe("Bookings");
  });
  it("has no customer, Android or payroll routes", () => {
    expect(ADMIN_ROUTES.some((r) => /payroll|portal|android|staff/.test(r.path))).toBe(false);
    expect(readFileSync(resolve(__dirname, "routes.ts"), "utf8")).not.toMatch(/payroll/i);
  });
});
