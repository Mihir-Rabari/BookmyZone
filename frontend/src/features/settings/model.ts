import { majorToMinor, minorToMajor } from "@/features/config-kit/minor";

export interface PolicyDraft {
  showUpGraceMinutes: string;
  shiftAllowance: string;
  holdMinutes: string;
  gridMinutes: string;
  allowedDurations: string;
  bookingHorizonDays: string;
  feeMode: "percent" | "fixed";
  feePercent: string;
  feeFixed: string;
}

const str = (v: unknown) => (typeof v === "number" ? String(v) : "");

export function draftFromValues(values: Record<string, unknown>): PolicyDraft {
  const fixed = typeof values.cancellationFeeFixedMinor === "number" ? values.cancellationFeeFixedMinor : null;
  const mode = values.cancellationFeeMode === "fixed" || (values.cancellationFeeMode === undefined && fixed !== null && fixed > 0) ? "fixed" : "percent";
  return {
    showUpGraceMinutes: str(values.showUpGraceMinutes),
    shiftAllowance: str(values.shiftAllowance),
    holdMinutes: str(values.holdMinutes),
    gridMinutes: str(values.gridMinutes),
    allowedDurations: Array.isArray(values.allowedDurationsMinutes) ? (values.allowedDurationsMinutes as number[]).join(", ") : "",
    bookingHorizonDays: str(values.bookingHorizonDays),
    feeMode: mode,
    feePercent: str(values.cancellationFeePercent),
    feeFixed: fixed === null ? "" : minorToMajor(fixed),
  };
}

const int = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : null);

/**
 * `unsupported` lists fields the backend contract cannot express (ConfigDoc.unsupported); they are not validated or sent.
 * Policy values the admin can set. Optional values left blank are omitted, never defaulted:
 * pending policy decisions stay visible as "not configured". The cancellation fee is either
 * a percentage or a fixed amount, never both.
 */
export function validatePolicies(d: PolicyDraft, unsupported: readonly string[] = []): { errors: Record<string, string>; values: Record<string, unknown> | null } {
  const errors: Record<string, string> = {};
  const out: Record<string, unknown> = {};

  const grace = int(d.showUpGraceMinutes);
  if (grace === null || grace > 1440) errors.showUpGraceMinutes = "Enter whole minutes from 0 to 1440. Zero allows check-in at the start time only.";
  else out.showUpGraceMinutes = grace;

  if (!unsupported.includes("shiftAllowance")) {
    const shift = int(d.shiftAllowance);
    if (shift === null || shift > 20) errors.shiftAllowance = "Enter a whole number from 0 to 20";
    else out.shiftAllowance = shift;
  }

  const hold = int(d.holdMinutes);
  if (hold === null || hold < 1 || hold > 240) errors.holdMinutes = "Enter whole minutes from 1 to 240";
  else out.holdMinutes = hold;

  let grid: number | null = null;
  if (d.gridMinutes.trim() !== "") {
    grid = int(d.gridMinutes);
    if (grid === null || grid < 5 || grid > 240) errors.gridMinutes = "Enter whole minutes from 5 to 240";
    else out.gridMinutes = grid;
  }

  if (!unsupported.includes("allowedDurationsMinutes") && d.allowedDurations.trim() !== "") {
    const parts = d.allowedDurations.split(",").map((p) => p.trim());
    const nums = parts.map(int);
    if (nums.some((n) => n === null || n < 1)) errors.allowedDurations = "Use whole minutes separated by commas, for example 30, 60, 90";
    else if (new Set(nums).size !== nums.length) errors.allowedDurations = "Each duration can appear once";
    else if (grid && !errors.gridMinutes && (nums as number[]).some((n) => n % grid! !== 0)) errors.allowedDurations = `Every duration must be a multiple of the ${grid} minute grid`;
    else out.allowedDurationsMinutes = (nums as number[]).sort((a, b) => a - b);
  }

  if (d.bookingHorizonDays.trim() !== "") {
    const h = int(d.bookingHorizonDays);
    if (h === null || h < 1 || h > 730) errors.bookingHorizonDays = "Enter whole days from 1 to 730";
    else out.bookingHorizonDays = h;
  }

  out.cancellationFeeMode = d.feeMode;
  if (d.feeMode === "percent") {
    const p = int(d.feePercent);
    if (p === null || p > 100) errors.feePercent = "Enter a whole percentage from 0 to 100";
    else {
      out.cancellationFeePercent = p;
      out.cancellationFeeFixedMinor = null;
    }
  } else {
    const f = majorToMinor(d.feeFixed);
    if (f === null) errors.feeFixed = "Enter an amount such as 50.00";
    else {
      out.cancellationFeeFixedMinor = f;
      out.cancellationFeePercent = null;
    }
  }
  return Object.keys(errors).length ? { errors, values: null } : { errors, values: out };
}
