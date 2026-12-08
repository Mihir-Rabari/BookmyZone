import { majorToMinor, minorToMajor } from "@/features/config-kit/minor";

/** Backend bound: bookings.shift_count is limited to 0..1 in the database. */
export const MAX_SHIFT_ALLOWANCE = 1;

/** U-10 / grace correction: decided defaults, used only when the stored document has no value. */
export const DEFAULT_SHOW_UP_GRACE_MINUTES = 10;
export const DEFAULT_BACKUP_RETENTION_DAYS = 30;
export const MAX_BACKUP_RETENTION_DAYS = 3650;
/** U-2: no cancellation fee unless the owner sets one. */
export const DEFAULT_CANCELLATION_FEE_PERCENT = 0;
/** U-2: the fee is always computed on the amount captured. */
export const CANCELLATION_FEE_BASIS = "captured_amount";
export const MAX_CANCELLATION_DEADLINE_MINUTES = 60 * 24 * 30;

export interface PolicyDraft {
  backupRetentionDays: string;
  showUpGraceMinutes: string;
  shiftAllowance: string;
  holdMinutes: string;
  gridMinutes: string;
  allowedDurations: string;
  minDuration: string;
  maxDuration: string;
  bookingHorizonDays: string;
  /** Most accessories one booking may carry. 0 means none. */
  maxAccessoriesPerBooking: string;
  /** A booking must name a game (server rule; on unless the venue turned it off). */
  requireGame: boolean;
  feeMode: "percent" | "fixed";
  feePercent: string;
  feeFixed: string;
  /** Minutes before the start after which the fee applies. 0 means the fee applies from the start time only. */
  cancellationDeadlineMinutes: string;
}

const str = (v: unknown) => (typeof v === "number" ? String(v) : "");

export function draftFromValues(values: Record<string, unknown>): PolicyDraft {
  const fixed = typeof values.cancellationFeeFixedMinor === "number" ? values.cancellationFeeFixedMinor : null;
  const mode = values.cancellationFeeMode === "fixed" || (values.cancellationFeeMode === undefined && fixed !== null && fixed > 0) ? "fixed" : "percent";
  return {
    showUpGraceMinutes: typeof values.showUpGraceMinutes === "number" ? String(values.showUpGraceMinutes) : String(DEFAULT_SHOW_UP_GRACE_MINUTES),
    backupRetentionDays: typeof values.backupRetentionDays === "number" ? String(values.backupRetentionDays) : String(DEFAULT_BACKUP_RETENTION_DAYS),
    shiftAllowance: str(values.shiftAllowance),
    holdMinutes: str(values.holdMinutes),
    gridMinutes: str(values.gridMinutes),
    allowedDurations: Array.isArray(values.allowedDurationsMinutes) ? (values.allowedDurationsMinutes as number[]).join(", ") : "",
    minDuration: str(values.minDurationMinutes),
    maxDuration: str(values.maxDurationMinutes),
    bookingHorizonDays: str(values.bookingHorizonDays),
    maxAccessoriesPerBooking: str(values.maxAccessoriesPerBooking) || "1",
    requireGame: values.requireGame !== false,
    feeMode: mode,
    feePercent: typeof values.cancellationFeePercent === "number" ? String(values.cancellationFeePercent) : String(DEFAULT_CANCELLATION_FEE_PERCENT),
    cancellationDeadlineMinutes: typeof values.cancellationDeadlineMinutes === "number" ? String(values.cancellationDeadlineMinutes) : "0",
    feeFixed: fixed === null ? "" : minorToMajor(fixed),
  };
}

const int = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : null);

/**
 * Policy values the admin can set. Optional values left blank are omitted, never defaulted:
 * pending policy decisions stay visible as "not configured". The cancellation fee is either
 * a percentage or a fixed amount, never both.
 */
export function validatePolicies(d: PolicyDraft): { errors: Record<string, string>; values: Record<string, unknown> | null } {
  const errors: Record<string, string> = {};
  const out: Record<string, unknown> = {};

  const grace = int(d.showUpGraceMinutes);
  if (grace === null || grace > 240) errors.showUpGraceMinutes = "Enter whole minutes from 0 to 240. Zero allows check-in at the start time only.";
  else out.showUpGraceMinutes = grace;

  const retention = int(d.backupRetentionDays);
  if (retention === null || retention < 1 || retention > MAX_BACKUP_RETENTION_DAYS) errors.backupRetentionDays = `Enter whole days from 1 to ${MAX_BACKUP_RETENTION_DAYS}`;
  else out.backupRetentionDays = retention;

  const shift = int(d.shiftAllowance);
  if (shift === null || shift > MAX_SHIFT_ALLOWANCE) errors.shiftAllowance = `Enter ${MAX_SHIFT_ALLOWANCE === 1 ? "0 or 1" : `a whole number from 0 to ${MAX_SHIFT_ALLOWANCE}`}. The backend allows at most ${MAX_SHIFT_ALLOWANCE} successful shift per booking.`;
  else out.shiftAllowance = shift;

  const hold = int(d.holdMinutes);
  if (hold === null || hold < 1 || hold > 60) errors.holdMinutes = "Enter whole minutes from 1 to 60";
  else out.holdMinutes = hold;

  let grid: number | null = null;
  if (d.gridMinutes.trim() !== "") {
    grid = int(d.gridMinutes);
    if (grid === null || grid < 5 || grid > 120) errors.gridMinutes = "Enter whole minutes from 5 to 120";
    else out.gridMinutes = grid;
  }

  // Cleared optional values must override the loaded document, so they are explicit undefined (dropped from JSON).
  out.minDurationMinutes = undefined;
  out.maxDurationMinutes = undefined;
  out.allowedDurationsMinutes = undefined;
  const minD = d.minDuration.trim() === "" ? undefined : int(d.minDuration);
  const maxD = d.maxDuration.trim() === "" ? undefined : int(d.maxDuration);
  if (minD === null || (minD !== undefined && (minD < 1 || minD > 1440))) errors.minDuration = "Enter whole minutes from 1 to 1440";
  if (maxD === null || (maxD !== undefined && (maxD < 1 || maxD > 1440))) errors.maxDuration = "Enter whole minutes from 1 to 1440";
  if (typeof minD === "number" && typeof maxD === "number" && !errors.minDuration && !errors.maxDuration && minD > maxD) errors.maxDuration = "Must be at least the shortest duration";
  if (typeof minD === "number" && !errors.minDuration) out.minDurationMinutes = minD;
  if (typeof maxD === "number" && !errors.maxDuration) out.maxDurationMinutes = maxD;

  if (d.allowedDurations.trim() !== "") {
    const parts = d.allowedDurations.split(",").map((p) => p.trim());
    const nums = parts.map(int);
    if (nums.some((n) => n === null || n < 1)) errors.allowedDurations = "Use whole minutes separated by commas, for example 30, 60, 90";
    else if (new Set(nums).size !== nums.length) errors.allowedDurations = "Each duration can appear once";
    else if (grid && !errors.gridMinutes && (nums as number[]).some((n) => n % grid! !== 0)) errors.allowedDurations = `Every duration must be a multiple of the ${grid} minute grid`;
    else if (typeof minD === "number" && !errors.minDuration && (nums as number[]).some((n) => n < minD)) errors.allowedDurations = `Every duration must be at least ${minD} minutes`;
    else if (typeof maxD === "number" && !errors.maxDuration && (nums as number[]).some((n) => n > maxD)) errors.allowedDurations = `Every duration must be at most ${maxD} minutes`;
    else out.allowedDurationsMinutes = (nums as number[]).sort((a, b) => a - b);
  }

  if (d.bookingHorizonDays.trim() !== "") {
    const h = int(d.bookingHorizonDays);
    if (h === null || h < 1 || h > 365) errors.bookingHorizonDays = "Enter whole days from 1 to 365";
    else out.bookingHorizonDays = h;
  }

  const maxAcc = int(d.maxAccessoriesPerBooking);
  if (maxAcc === null || maxAcc > 20) errors.maxAccessoriesPerBooking = "Enter a whole number from 0 to 20";
  else out.maxAccessoriesPerBooking = maxAcc;
  out.requireGame = d.requireGame;

  const deadline = int(d.cancellationDeadlineMinutes);
  if (deadline === null || deadline > MAX_CANCELLATION_DEADLINE_MINUTES) errors.cancellationDeadlineMinutes = `Enter whole minutes from 0 to ${MAX_CANCELLATION_DEADLINE_MINUTES}`;
  else out.cancellationDeadlineMinutes = deadline;
  out.cancellationFeeBasis = CANCELLATION_FEE_BASIS;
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
