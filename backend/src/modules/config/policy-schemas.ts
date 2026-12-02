import { z } from 'zod';

export const POLICY_KINDS = ['booking_rules', 'showup', 'hold', 'shift', 'cancellation'] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];

export const bookingRules = z.strictObject({
  kind: z.literal('booking_rules'),
  slotIntervalMinutes: z.number().int().min(5).max(120).default(15),
  leadTimeMinutes: z.number().int().min(0).max(1440).default(10),
  horizonDays: z.number().int().min(1).max(365).default(60),
});
export const showup = z.strictObject({ kind: z.literal('showup'), graceMinutes: z.number().int().min(0).max(240).default(15) });
export const hold = z.strictObject({ kind: z.literal('hold'), holdMinutes: z.number().int().min(1).max(60).default(10) });
export const shift = z.strictObject({ kind: z.literal('shift'), searchHorizonHours: z.number().int().min(1).max(168).default(72) });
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
