import { describe, expect, it } from "vitest";
import { autopayVisible, awaitingUtr, expiringToday, isExpiringToday } from "./expiry";

describe("membership expiry helpers", () => {
  it("flags only active terms the server marks as expiring today", () => {
    expect(isExpiringToday({ status: "active", expiringToday: true })).toBe(true);
    expect(isExpiringToday({ status: "active", expiringToday: false })).toBe(false);
    expect(isExpiringToday({ status: "expired", expiringToday: true })).toBe(false);
    expect(isExpiringToday({ status: "active" })).toBe(false);
  });
  it("filters a list", () => {
    const items = [{ id: 1, status: "active" as const, expiringToday: true }, { id: 2, status: "active" as const, expiringToday: false }];
    expect(expiringToday(items).map((i) => i.id)).toEqual([1]);
  });
  it("detects terms awaiting a UTR", () => {
    expect(awaitingUtr({ status: "pending_payment" })).toBe(true);
    expect(awaitingUtr({ status: "pending_confirmation" })).toBe(true);
    expect(awaitingUtr({ status: "active" })).toBe(false);
  });
  it("hides autopay unless the server enables it", () => {
    expect(autopayVisible([{}, { autopayEnabled: false }])).toBe(false);
    expect(autopayVisible([{ autopayEnabled: true }])).toBe(true);
  });
});
