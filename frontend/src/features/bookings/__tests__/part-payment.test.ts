import { describe, expect, it } from "vitest";
import { checkPaidNow } from "../BookingWizardScreen";

describe("part payment (U-9)", () => {
  it("treats blank or the full total as a full payment", () => {
    expect(checkPaidNow("", "30000")).toEqual({ minor: null });
    expect(checkPaidNow("300", "30000")).toEqual({ minor: null });
  });
  it("returns the minor amount for a smaller payment", () => {
    expect(checkPaidNow("100.50", "30000")).toEqual({ minor: "10050" });
  });
  it("rejects junk and amounts above the total", () => {
    for (const bad of ["abc", "-5", "300.01"]) expect(checkPaidNow(bad, "30000").error, bad).toBeDefined();
  });
  it("accepts 0 for cash: pay nothing now and settle at the end of the session", () => {
    for (const zero of ["0", "0.00", "00"]) expect(checkPaidNow(zero, "30000"), zero).toEqual({ minor: "0" });
    expect(checkPaidNow("0", "0")).toEqual({ minor: null });
  });
});
