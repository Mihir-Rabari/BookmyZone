import { z } from 'zod';

export const POLICY_KINDS = ['booking_rules', 'showup', 'hold', 'shift', 'cancellation'] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];

export const bookingRules = z
  .strictObject({
    kind: z.literal('booking_rules'),
    slotIntervalMinutes: z.number().int().min(5).max(120).default(15),
    leadTimeMinutes: z.number().int().min(0).max(1440).default(10),
    horizonDays: z.number().int().min(1).max(365).default(60),
    /** Supported durations (FR 3.1). Omitted: any positive multiple of the slot interval (previous behavior). */
    allowedDurationsMinutes: z.array(z.number().int().min(1).max(1440)).min(1).max(48).optional(),
    minDurationMinutes: z.number().int().min(1).max(1440).optional(),
    maxDurationMinutes: z.number().int().min(1).max(1440).optional(),
    /** Most accessories one booking may carry (simulator setting). */
    maxAccessoriesPerBooking: z.number().int().min(0).max(20).default(1),
    /** A booking must name a game. On unless a version says otherwise (versions published before this setting existed parse as on). BOOKING_REQUIRE_GAME_DEFAULT=false flips the fallback for test suites. */
    requireGame: z.boolean().default(() => process.env.BOOKING_REQUIRE_GAME_DEFAULT !== 'false'),
  })
  .superRefine((v, ctx) => {
    const list = v.allowedDurationsMinutes;
    if (list) {
      if (new Set(list).size !== list.length) ctx.addIssue({ code: 'custom', path: ['allowedDurationsMinutes'], message: 'durations must be unique' });
      list.forEach((d, i) => {
        if (d % v.slotIntervalMinutes !== 0) ctx.addIssue({ code: 'custom', path: ['allowedDurationsMinutes', i], message: `must be a multiple of the ${v.slotIntervalMinutes} minute slot interval` });
        if (v.minDurationMinutes !== undefined && d < v.minDurationMinutes) ctx.addIssue({ code: 'custom', path: ['allowedDurationsMinutes', i], message: 'below minDurationMinutes' });
        if (v.maxDurationMinutes !== undefined && d > v.maxDurationMinutes) ctx.addIssue({ code: 'custom', path: ['allowedDurationsMinutes', i], message: 'above maxDurationMinutes' });
      });
    }
    if (v.minDurationMinutes !== undefined && v.maxDurationMinutes !== undefined && v.minDurationMinutes > v.maxDurationMinutes) {
      ctx.addIssue({ code: 'custom', path: ['maxDurationMinutes'], message: 'must be at least minDurationMinutes' });
    }
  });

/** True when the duration is bookable under the booking rules (list, bounds, and slot-interval multiple). */
export function isDurationAllowed(rb: Pick<BookingRules, 'slotIntervalMinutes' | 'allowedDurationsMinutes' | 'minDurationMinutes' | 'maxDurationMinutes'>, minutes: number): boolean {
  if (!Number.isInteger(minutes) || minutes <= 0 || minutes % rb.slotIntervalMinutes !== 0) return false;
  if (rb.allowedDurationsMinutes && !rb.allowedDurationsMinutes.includes(minutes)) return false;
  if (rb.minDurationMinutes !== undefined && minutes < rb.minDurationMinutes) return false;
  if (rb.maxDurationMinutes !== undefined && minutes > rb.maxDurationMinutes) return false;
  return true;
}

/** Why a duration was rejected, for the INVALID_DURATION error details. */
export function durationDetails(rb: BookingRules) {
  return {
    slotIntervalMinutes: rb.slotIntervalMinutes,
    ...(rb.allowedDurationsMinutes ? { allowedDurationsMinutes: rb.allowedDurationsMinutes } : {}),
    ...(rb.minDurationMinutes !== undefined ? { minDurationMinutes: rb.minDurationMinutes } : {}),
    ...(rb.maxDurationMinutes !== undefined ? { maxDurationMinutes: rb.maxDurationMinutes } : {}),
  };
}
/** Round 3 (owner): default show-up grace is 10 minutes, configurable down to 0. Published versions keep their stored value (migration 0009 makes it explicit). */
export const DEFAULT_GRACE_MINUTES = 10;
export const showup = z.strictObject({ kind: z.literal('showup'), graceMinutes: z.number().int().min(0).max(240).default(DEFAULT_GRACE_MINUTES) });
export const NEW_VENUE_GRACE_MINUTES = DEFAULT_GRACE_MINUTES;
export const hold = z.strictObject({ kind: z.literal('hold'), holdMinutes: z.number().int().min(1).max(60).default(7) });
/**
 * `maxSuccessfulShifts` is the shared shift allowance per booking (FR 3.1, 10.3). The database keeps the hard bound
 * (`bookings.shift_count` CHECK 0..1 and the one-success unique index), so the configurable range is 0..1 until a migration widens both.
 */
export const MAX_SHIFT_ALLOWANCE = 1;
export const shift = z.strictObject({
  kind: z.literal('shift'),
  searchHorizonHours: z.number().int().min(1).max(168).default(72),
  maxSuccessfulShifts: z.number().int().min(0).max(MAX_SHIFT_ALLOWANCE).default(1),
});
export const cancellation = z
  .strictObject({
    kind: z.literal('cancellation'),
    mode: z.enum(['none', 'fixed', 'percent']).default('none'),
    fixedMinor: z.string().regex(/^\d+$/).optional(),
    percent: z.number().min(0).max(100).optional(),
    freeUntilMinutesBefore: z.number().int().min(0).default(0),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'fixed' && v.fixedMinor === undefined) ctx.addIssue({ code: 'custom', path: ['fixedMinor'], message: 'required for fixed mode' });
    if (v.mode === 'percent' && v.percent === undefined) ctx.addIssue({ code: 'custom', path: ['percent'], message: 'required for percent mode' });
    if (v.mode !== 'fixed' && v.fixedMinor !== undefined) ctx.addIssue({ code: 'custom', path: ['fixedMinor'], message: 'fixed OR percentage, not both' });
    if (v.mode !== 'percent' && v.percent !== undefined) ctx.addIssue({ code: 'custom', path: ['percent'], message: 'fixed OR percentage, not both' });
  });

export const policyPayload = z.discriminatedUnion('kind', [bookingRules, showup, hold, shift, cancellation]);

export type BookingRules = z.infer<typeof bookingRules>;
export type ShowupPolicy = z.infer<typeof showup>;
export type HoldPolicy = z.infer<typeof hold>;
export type ShiftPolicy = z.infer<typeof shift>;
export type CancellationPolicy = z.infer<typeof cancellation>;

export const DEFAULT_RULES = {
  booking_rules: bookingRules.parse({ kind: 'booking_rules' }),
  showup: showup.parse({ kind: 'showup' }),
  hold: hold.parse({ kind: 'hold' }),
  shift: shift.parse({ kind: 'shift' }),
  cancellation: cancellation.parse({ kind: 'cancellation' }),
};

export interface EffectiveRules {
  booking_rules: BookingRules;
  showup: ShowupPolicy;
  hold: HoldPolicy;
  shift: ShiftPolicy;
  cancellation: CancellationPolicy;
  /** policy_versions.id used per kind (null when defaults apply). */
  versionIds: Partial<Record<PolicyKind, string>>;
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

export const schedulePayload = z.strictObject({
  weekly: z
    .array(z.strictObject({ weekday: z.number().int().min(0).max(6), opensLocal: time, closesLocal: time, overnight: z.boolean().default(false) }))
    .min(1)
    .max(28),
  exceptions: z
    .array(
      z.strictObject({
        startDate: date,
        endDate: date,
        closed: z.boolean().default(true),
        opensLocal: time.optional(),
        closesLocal: time.optional(),
        label: z.string().max(200).optional(),
      }),
    )
    .max(400)
    .default([]),
}).superRefine((v, ctx) => {
  // Several opening windows per weekday are allowed (split shifts); they must not overlap, including an overnight window running into the next day.
  const WEEK = 7 * 1440;
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const spans = v.weekly.map((w, i) => {
    const o = mins(w.opensLocal);
    const c = mins(w.closesLocal);
    if (!w.overnight && c <= o) ctx.addIssue({ code: 'custom', path: ['weekly', i, 'closesLocal'], message: 'closing must be after opening (set overnight for a window that ends the next day)' });
    if (w.overnight && c > o) ctx.addIssue({ code: 'custom', path: ['weekly', i, 'closesLocal'], message: 'an overnight window must close at or before its opening time' });
    const len = w.overnight ? c + 1440 - o : c - o;
    return { s: w.weekday * 1440 + o, e: w.weekday * 1440 + o + len };
  });
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length; j++) {
      const a = spans[i]!;
      const b = spans[j]!;
      if ([0, WEEK, -WEEK].some((shift) => a.s < b.e + shift && b.s + shift < a.e)) {
        ctx.addIssue({ code: 'custom', path: ['weekly', j], message: 'opening windows must not overlap' });
        break;
      }
    }
  }
});
export type SchedulePayload = z.infer<typeof schedulePayload>;

export const tariffPayload = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        targetKind: z.enum(['station', 'station_type', 'game', 'accessory']),
        targetId: z.uuid(),
        playerCount: z.number().int().min(1).nullable().default(null),
        durationMinutes: z.number().int().min(1),
        amountMinor: z.string().regex(/^\d{1,15}$/),
        mode: z.enum(['base', 'addon', 'own']).default('base'),
      }),
    )
    .min(1)
    .max(5000),
});
export type TariffPayload = z.infer<typeof tariffPayload>;

export const publishBody = z.strictObject({
  expectedVersion: z.number().int().min(0),
  payload: z.unknown(),
  effectiveAt: z.iso.datetime().optional(),
  resolution: z.strictObject({ acknowledgeExistingBookings: z.literal(true), note: z.string().min(1).max(500) }).optional(),
});
export const previewBody = z.unknown();
