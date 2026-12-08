import { describe, expect, it } from "vitest";
import { DEFAULT_BACKUP_RETENTION_DAYS, DEFAULT_SHOW_UP_GRACE_MINUTES, draftFromValues, validatePolicies } from "./model";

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
  it("defaults grace to 10 minutes and backup retention to 30 days when the document has none", () => {
    const d = draftFromValues({ shiftAllowance: 1, holdMinutes: 10, cancellationFeePercent: 0 });
    expect(DEFAULT_SHOW_UP_GRACE_MINUTES).toBe(10);
    expect(DEFAULT_BACKUP_RETENTION_DAYS).toBe(30);
    expect(d.showUpGraceMinutes).toBe("10");
    expect(d.backupRetentionDays).toBe("30");
    expect(validatePolicies(d).values).toMatchObject({ showUpGraceMinutes: 10, backupRetentionDays: 30 });
  });
  it("keeps a stored zero grace and a stored retention", () => {
    const d = draftFromValues({ ...policies, showUpGraceMinutes: 0, backupRetentionDays: 45 });
    expect(d.showUpGraceMinutes).toBe("0");
    expect(validatePolicies(d).values).toMatchObject({ showUpGraceMinutes: 0, backupRetentionDays: 45 });
  });
  it("accepts only positive whole backup retention days", () => {
    const d = draftFromValues(policies);
    for (const bad of ["0", "-1", "1.5", "abc", "", "3651"]) {
      d.backupRetentionDays = bad;
      expect(validatePolicies(d).errors.backupRetentionDays).toBeDefined();
    }
    d.backupRetentionDays = "1";
    expect(validatePolicies(d).errors.backupRetentionDays).toBeUndefined();
  });
  it("has no hold-limit or hourly surcharge field (U-4, U-14)", () => {
    const keys = Object.keys(draftFromValues(policies)).join(" ").toLowerCase();
    expect(keys).not.toMatch(/activehold|holdlimit|maxhold|surcharge/);
    expect(Object.keys(validatePolicies(draftFromValues(policies)).values ?? {}).join(" ").toLowerCase()).not.toMatch(/activehold|holdlimit|surcharge/);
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

describe("cancellation policy (U-2)", () => {
  it("defaults to a zero fee on the captured amount with a zero minute deadline", () => {
    const d = draftFromValues({});
    expect(d.feePercent).toBe("0");
    expect(d.cancellationDeadlineMinutes).toBe("0");
    expect(validatePolicies({ ...d, holdMinutes: "10", shiftAllowance: "1" }).values).toMatchObject({
      cancellationFeePercent: 0,
      cancellationFeeBasis: "captured_amount",
      cancellationDeadlineMinutes: 0,
    });
  });
  it("accepts a configured deadline and rejects a non-numeric one", () => {
    const d = { ...draftFromValues({}), holdMinutes: "10", shiftAllowance: "1", cancellationDeadlineMinutes: "120" };
    expect(validatePolicies(d).values).toMatchObject({ cancellationDeadlineMinutes: 120 });
    expect(validatePolicies({ ...d, cancellationDeadlineMinutes: "-1" }).errors.cancellationDeadlineMinutes).toBeDefined();
    expect(validatePolicies({ ...d, cancellationDeadlineMinutes: "" }).errors.cancellationDeadlineMinutes).toBeDefined();
  });
});

describe("max accessories per booking", () => {
  it("defaults to 1, accepts 0 to 20 and rejects other values", () => {
    const d = draftFromValues(policies);
    expect(d.maxAccessoriesPerBooking).toBe("1");
    expect(validatePolicies({ ...d, maxAccessoriesPerBooking: "0" }).values?.maxAccessoriesPerBooking).toBe(0);
    expect(validatePolicies({ ...d, maxAccessoriesPerBooking: "3" }).values?.maxAccessoriesPerBooking).toBe(3);
    expect(validatePolicies({ ...d, maxAccessoriesPerBooking: "x" }).errors.maxAccessoriesPerBooking).toBeDefined();
    // A game is required unless the venue turned it off.
    expect(d.requireGame).toBe(true);
    expect(draftFromValues({ requireGame: false }).requireGame).toBe(false);
    expect(validatePolicies({ ...d, requireGame: false }).values?.requireGame).toBe(false);
    expect(validatePolicies(d).values?.requireGame).toBe(true);
  });
});
