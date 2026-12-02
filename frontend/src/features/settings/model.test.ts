import { describe, expect, it } from "vitest";
import { draftFromValues, validatePolicies } from "./model";

const policies = { showUpGraceMinutes: 10, shiftAllowance: 1, cancellationFeePercent: 0, holdMinutes: 10 };

describe("settings policy model", () => {
  it("loads existing values without inventing defaults", () => {
    const d = draftFromValues(policies);
    expect(d.gridMinutes).toBe("");
    const r = validatePolicies(d);
    expect(r.values).toMatchObject({ showUpGraceMinutes: 10, holdMinutes: 10, cancellationFeeMode: "percent", cancellationFeePercent: 0 });
    expect(r.values).not.toHaveProperty("gridMinutes");
  });
  it("accepts zero grace and rejects negatives and text", () => {
    const d = draftFromValues(policies);
    d.showUpGraceMinutes = "0";
    expect(validatePolicies(d).values?.showUpGraceMinutes).toBe(0);
    d.showUpGraceMinutes = "-1";
    expect(validatePolicies(d).errors.showUpGraceMinutes).toBeDefined();
  });
  it("sends either a percentage or a fixed fee, never both", () => {
    const d = draftFromValues(policies);
    d.feeMode = "fixed";
    d.feeFixed = "50.50";
    expect(validatePolicies(d).values).toMatchObject({ cancellationFeeMode: "fixed", cancellationFeeFixedMinor: 5050, cancellationFeePercent: null });
    d.feeMode = "percent";
    d.feePercent = "101";
    expect(validatePolicies(d).errors.feePercent).toBeDefined();
  });
  it("requires durations on the grid", () => {
    const d = draftFromValues(policies);
    d.gridMinutes = "30";
    d.allowedDurations = "30, 45";
    expect(validatePolicies(d).errors.allowedDurations).toMatch(/multiple/);
    d.allowedDurations = "90, 30, 60";
    expect(validatePolicies(d).values?.allowedDurationsMinutes).toEqual([30, 60, 90]);
  });
  it("skips fields the backend contract cannot express and never sends them", () => {
    const d = draftFromValues({ showUpGraceMinutes: 10, holdMinutes: 10, cancellationFeePercent: 0 });
    expect(validatePolicies(d).errors.shiftAllowance).toBeDefined();
    const r = validatePolicies(d, ["shiftAllowance", "allowedDurationsMinutes"]);
    expect(r.errors).toEqual({});
    expect(r.values).not.toHaveProperty("shiftAllowance");
    expect(r.values).not.toHaveProperty("allowedDurationsMinutes");
  });
});
