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
  it("limits the shift allowance to the backend bound and sends it", () => {
    const d = draftFromValues({ ...policies, shiftAllowance: 0 });
    expect(validatePolicies(d).values?.shiftAllowance).toBe(0);
    d.shiftAllowance = "2";
    expect(validatePolicies(d).errors.shiftAllowance).toMatch(/at most 1/);
    d.shiftAllowance = "";
    expect(validatePolicies(d).errors.shiftAllowance).toBeDefined();
  });
  it("validates duration bounds against the list and clears removed values", () => {
    const d = draftFromValues({ ...policies, gridMinutes: 15, allowedDurationsMinutes: [30, 60], minDurationMinutes: 30, maxDurationMinutes: 120 });
    expect(d).toMatchObject({ allowedDurations: "30, 60", minDuration: "30", maxDuration: "120" });
    expect(validatePolicies(d).values).toMatchObject({ allowedDurationsMinutes: [30, 60], minDurationMinutes: 30, maxDurationMinutes: 120 });
    d.maxDuration = "45";
    expect(validatePolicies(d).errors.allowedDurations).toMatch(/at most 45/);
    d.maxDuration = "20";
    expect(validatePolicies(d).errors.maxDuration).toMatch(/at least/);
    const cleared = { ...d, allowedDurations: "", minDuration: "", maxDuration: "" };
    const r = validatePolicies(cleared);
    expect(r.errors).toEqual({});
    expect({ ...{ allowedDurationsMinutes: [30] }, ...r.values }.allowedDurationsMinutes).toBeUndefined();
  });
});
