/**
 * Zod schemas for API DTOs, hand-typed from bmz-backend/docs/backend/api-contracts.md.
 * PROVISIONAL: exact DTOs are pending the backend OpenAPI document. When it is
 * published, `npm run api:generate` + the contract test compare these against it.
 * Conventions: camelCase, UUID ids, ISO UTC instants, local dates YYYY-MM-DD,
 * money as {amountMinor: string, currency}, minutes as integers.
 */
import { z } from "zod";

export const isoInstant = z.string().datetime({ offset: true });
export const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const moneySchema = z.object({
  amountMinor: z.string().regex(/^-?\d+$/),
  currency: z.string().length(3),
});
export type Money = z.infer<typeof moneySchema>;

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });
export type Page<T> = { items: T[]; nextCursor: string | null };

export interface ListParams {
  q?: string;
  status?: string;
  cursor?: string;
  /** Default 50, max 100 (proposed). */
  limit?: number;
  [extra: string]: string | number | boolean | undefined;
}

// ---------- auth ----------
export const roleSchema = z.enum(["owner", "manager", "operator"]);
export type Role = z.infer<typeof roleSchema>;

export const sessionSchema = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string(), role: roleSchema }),
  /** May be empty: an authenticated user without venue access gets a "no access" state. */
  venues: z.array(z.object({ id: z.string(), name: z.string(), timezone: z.string() })),
  /** Role per venue id. When absent (mock), `user.role` applies to every venue. */
  venueRoles: z.record(z.string(), roleSchema).optional(),
  mfaVerified: z.boolean(),
});
export type Session = z.infer<typeof sessionSchema>;

export const loginResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ok"), session: sessionSchema }),
  z.object({ status: z.literal("mfa_required") }),
]);
export type LoginResult = z.infer<typeof loginResultSchema>;

export const okSchema = z.object({ ok: z.literal(true) });

/** Better Auth two-factor `enable`: provisioning URI plus one-time backup codes (shown once). */
export const mfaEnrollmentSchema = z.object({
  totpURI: z.string().startsWith("otpauth://totp/"),
  backupCodes: z.array(z.string()),
});
export type MfaEnrollment = z.infer<typeof mfaEnrollmentSchema>;
/** Better Auth two-factor `get-totp-uri`. */
export const mfaTotpUriSchema = z.object({ totpURI: z.string().startsWith("otpauth://totp/") });

// ---------- generic resources ----------
const resourceBase = z.object({
  id: z.string(),
  version: z.number().int(),
  name: z.string(),
  status: z.enum(["active", "archived"]),
  createdAt: isoInstant,
  updatedAt: isoInstant,
});

export const customerSchema = resourceBase.extend({
  phone: z.string(),
  email: z.string().nullable(),
  notes: z.string().nullable().optional(),
  // Not part of the published customer DTO: only the mock provides these. Screens render them only when present.
  uid: z.string().optional(),
  defaultPlanName: z.string().nullable().optional(),
  totalSpend: moneySchema.optional(),
  bookingCount: z.number().int().optional(),
});
export const stationTypeSchema = resourceBase.extend({
  /** Not part of the published station type DTO; only the mock provides it. */
  capacity: z.number().int().optional(),
  description: z.string().nullable(),
});
export const stationSchema = resourceBase.extend({
  stationTypeId: z.string(),
  capacity: z.number().int(),
  online: z.boolean(),
});
export const gameSchema = resourceBase.extend({
  compatibleStationTypeIds: z.array(z.string()),
  /** Published DTO: free | addon | own. */
  pricingMode: z.enum(["free", "addon", "own"]).optional(),
});
export const accessorySchema = resourceBase.extend({
  stockTotal: z.number().int(),
  pricingMode: z.enum(["free", "addon", "own"]),
});
export const assetCategorySchema = resourceBase;
export const assetSchema = resourceBase.extend({
  categoryId: z.string(),
  serialNumber: z.string().nullable(),
  condition: z.enum(["new", "good", "worn", "damaged"]),
  warrantyUntil: localDate.nullable(),
});
export const maintenanceSchema = resourceBase.extend({
  stationId: z.string().nullable(),
  assetId: z.string().nullable(),
  startAt: isoInstant,
  endAt: isoInstant,
  note: z.string().nullable(),
});
// ---------- membership rule AST (membership-rule-engine.md) ----------
const idList = z.array(z.string());
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const minorString = z.string().regex(/^\d+$/);

export const ruleEffectSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("included_minutes"), minutes: z.number().int().min(1) }),
  z.object({ type: z.literal("fixed_discount"), amountMinor: minorString }),
  z.object({ type: z.literal("percentage_discount"), percent: z.number().int().min(1).max(100) }),
  z.object({ type: z.literal("special_tariff"), hourlyRateMinor: minorString }),
  z.object({
    type: z.literal("earn_reward"),
    paidMinutes: z.number().int().min(1),
    rewardMinutes: z.number().int().min(1),
    accumulationDays: z.number().int().min(1).nullable(),
    expiryDays: z.number().int().min(1).nullable(),
  }),
]);
export type RuleEffect = z.infer<typeof ruleEffectSchema>;
export type RuleEffectType = RuleEffect["type"];

/** Compound resource predicate: every non-empty field must match (AND); lists match any member (OR). */
export const rulePredicateSchema = z.object({
  stationTypeIds: idList,
  stationIds: idList,
  gameIds: idList,
  accessoryIds: idList,
  excludeStationIds: idList,
  excludeGameIds: idList,
  excludeAccessoryIds: idList,
  /** Exact player count, null for any. */
  players: z.number().int().min(1).nullable(),
});
export type RulePredicate = z.infer<typeof rulePredicateSchema>;

export const ruleScheduleSchema = z.object({
  /** 0 = Sunday ... 6 = Saturday. Empty means every day. */
  days: z.array(z.number().int().min(0).max(6)),
  startTime: hhmm.nullable(),
  endTime: hhmm.nullable(),
});

export const membershipRuleSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1),
  predicate: rulePredicateSchema,
  schedule: ruleScheduleSchema,
  effect: ruleEffectSchema,
  repeatable: z.boolean(),
});
export type MembershipRule = z.infer<typeof membershipRuleSchema>;

export const membershipPlanSchema = resourceBase.extend({
  price: moneySchema,
  validityDays: z.number().int(),
  includedMinutes: z.number().int(),
  exclusiveAccess: z.boolean(),
  stackable: z.boolean(),
  priority: z.number().int(),
  ruleCount: z.number().int(),
  renewable: z.boolean().default(false),
  rules: z.array(membershipRuleSchema).default([]),
});
export const loyaltyProgramSchema = resourceBase.extend({
  periodDays: z.number().int(),
  expiryDays: z.number().int(),
  paidMinutesThreshold: z.number().int(),
  rewardMinutes: z.number().int(),
  rewardGameIds: idList.default([]),
  rewardAccessoryIds: idList.default([]),
});
export const expenseSchema = resourceBase.extend({
  category: z.string(),
  amount: moneySchema,
  incurredOn: localDate,
  note: z.string().nullable(),
});

/** Resource collections addressed as /venues/:venueId/<kind>. */
export const resourceSchemas = {
  customers: customerSchema,
  "station-types": stationTypeSchema,
  stations: stationSchema,
  games: gameSchema,
  accessories: accessorySchema,
  assets: assetSchema,
  "asset-categories": assetCategorySchema,
  maintenance: maintenanceSchema,
  "membership-plans": membershipPlanSchema,
  "loyalty-programs": loyaltyProgramSchema,
  expenses: expenseSchema,
} as const;
export type ResourceKind = keyof typeof resourceSchemas;
export const RESOURCE_KINDS = Object.keys(resourceSchemas) as ResourceKind[];
export type ResourceOf<K extends ResourceKind> = z.infer<(typeof resourceSchemas)[K]>;

export type Customer = ResourceOf<"customers">;
export type StationType = ResourceOf<"station-types">;
export type Station = ResourceOf<"stations">;
export type Game = ResourceOf<"games">;
export type Accessory = ResourceOf<"accessories">;
export type Asset = ResourceOf<"assets">;
export type MaintenanceRecord = ResourceOf<"maintenance">;
export type MembershipPlan = ResourceOf<"membership-plans">;
export type LoyaltyProgram = ResourceOf<"loyalty-programs">;
export type Expense = ResourceOf<"expenses">;

// ---------- availability, quotes ----------
export const availabilitySearchInputSchema = z.object({
  stationId: z.string().optional(),
  stationTypeId: z.string().optional(),
  players: z.number().int().min(1),
  gameId: z.string().optional(),
  accessoryId: z.string().optional(),
  from: isoInstant,
  to: isoInstant,
  durationMinutes: z.number().int().min(1),
});
export type AvailabilitySearchInput = z.infer<typeof availabilitySearchInputSchema>;

export const availabilitySlotSchema = z.object({
  stationId: z.string(),
  startAt: isoInstant,
  endAt: isoInstant,
  availability: z.enum(["full", "partial", "unavailable"]),
  availableMinutes: z.number().int(),
  reasons: z.array(z.string()),
});
export const availabilitySearchResultSchema = z.object({ slots: z.array(availabilitySlotSchema) });

export const quoteInputSchema = z.object({
  customerId: z.string(),
  stationId: z.string(),
  players: z.number().int().min(1),
  gameId: z.string(),
  accessoryId: z.string().optional(),
  startAt: isoInstant,
  durationMinutes: z.number().int().min(1),
  rewardSelection: z.string().optional(),
});
export type QuoteInput = z.infer<typeof quoteInputSchema>;

export const quoteSchema = z.object({
  quoteId: z.string(),
  expiresAt: isoInstant,
  lines: z.array(z.object({ label: z.string(), amount: moneySchema })),
  total: moneySchema,
  eligibleBenefits: z.array(z.string()),
  policyVersions: z.record(z.string(), z.string()),
});
export type Quote = z.infer<typeof quoteSchema>;

// ---------- bookings ----------
export const bookingStateSchema = z.enum([
  "pending_payment",
  "confirmed",
  "live",
  "released_attention",
  "completed",
  "cancelled",
  "no_show",
  "expired",
]);
export type BookingState = z.infer<typeof bookingStateSchema>;

export const paymentMethodSchema = z.enum(["cash", "upi", "razorpay"]);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

export const bookingSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  state: bookingStateSchema,
  customerId: z.string(),
  customerName: z.string(),
  stationId: z.string(),
  stationName: z.string(),
  gameId: z.string(),
  gameName: z.string(),
  accessoryId: z.string().nullable(),
  players: z.number().int(),
  originalStartAt: isoInstant,
  originalEndAt: isoInstant,
  currentStartAt: isoInstant,
  currentEndAt: isoInstant,
  durationMinutes: z.number().int(),
  total: moneySchema,
  paymentMethod: paymentMethodSchema,
  shiftUid: z.string().nullable(),
  permittedActions: z.array(z.string()),
});
export type Booking = z.infer<typeof bookingSchema>;

export const holdSchema = z.object({ id: z.string(), expiresAt: isoInstant });

export const paymentSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  bookingId: z.string().nullable(),
  membershipId: z.string().nullable(),
  method: paymentMethodSchema,
  status: z.enum(["created", "pending", "captured", "failed", "partial_refund", "refunded"]),
  amount: moneySchema,
  refunded: moneySchema,
  createdAt: isoInstant,
});
export type Payment = z.infer<typeof paymentSchema>;

export const sessionRecordSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  bookingId: z.string(),
  stationId: z.string(),
  stationName: z.string(),
  customerName: z.string(),
  state: z.enum(["live", "completed"]),
  startedAt: isoInstant,
  endedAt: isoInstant.nullable(),
  reservedMinutes: z.number().int(),
  actualMinutes: z.number().int().nullable(),
});
export type SessionRecord = z.infer<typeof sessionRecordSchema>;

export const bookingDetailSchema = z.object({
  booking: bookingSchema,
  quote: quoteSchema.nullable(),
  allocations: z.array(
    z.object({ id: z.string(), stationId: z.string(), startAt: isoInstant, endAt: isoInstant, active: z.boolean() }),
  ),
  session: sessionRecordSchema.nullable(),
  payments: z.array(paymentSchema),
  shifts: z.array(
    z.object({ shiftUid: z.string(), fromStartAt: isoInstant, toStartAt: isoInstant, reason: z.string(), at: isoInstant }),
  ),
});
export type BookingDetail = z.infer<typeof bookingDetailSchema>;

export const bookingCreateInputSchema = z.object({
  quoteId: z.string(),
  paymentMethod: paymentMethodSchema,
  expectedQuoteTotal: moneySchema,
});
export type BookingCreateInput = z.infer<typeof bookingCreateInputSchema>;

export const bookingCreateResultSchema = z.object({
  booking: bookingSchema,
  hold: holdSchema.nullable(),
  paymentOrder: z.object({ id: z.string(), providerOrderId: z.string().nullable() }).nullable(),
});

export const shiftAlternativeSchema = z.object({
  startAt: isoInstant,
  endAt: isoInstant,
  availability: z.enum(["full", "partial"]),
  availableMinutes: z.number().int(),
});
export const shiftSearchResultSchema = z.object({
  originalDurationMinutes: z.number().int(),
  alternatives: z.array(shiftAlternativeSchema),
});

export const cancelPreviewSchema = z.object({
  previewId: z.string(),
  refund: moneySchema,
  fee: moneySchema,
  rewardImpact: z.string().nullable(),
});

export const bookingActionResultSchema = z.object({
  booking: bookingSchema,
  shiftUid: z.string().nullable().optional(),
  refund: z.object({ id: z.string(), status: z.string() }).nullable().optional(),
  forfeiture: moneySchema.nullable().optional(),
});

export const sessionCompleteResultSchema = z.object({
  session: sessionRecordSchema,
  ledgerOutcome: z.string(),
});

// ---------- attention ----------
export const attentionCaseSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  kind: z.enum(["missed_check_in", "late_arrival", "overrun", "payment_mismatch", "dues"]),
  state: z.enum(["open", "resolved"]),
  bookingId: z.string().nullable(),
  customerName: z.string(),
  stationName: z.string().nullable(),
  openedAt: isoInstant,
  allocationReleased: z.boolean(),
  shiftAllowanceRemaining: z.number().int(),
  summary: z.string(),
});
export type AttentionCase = z.infer<typeof attentionCaseSchema>;

export const attentionActionSchema = z.enum([
  "correct_check_in",
  "shift",
  "wait",
  "cancel_refund",
  "no_show",
]);
export type AttentionAction = z.infer<typeof attentionActionSchema>;

export const attentionResolveResultSchema = z.object({
  case: attentionCaseSchema,
  booking: bookingSchema.nullable(),
});

// ---------- live floor, calendar ----------
export const liveFloorStationSchema = z.object({
  stationId: z.string(),
  stationName: z.string(),
  stationTypeName: z.string(),
  floorStatus: z.enum(["available", "hold", "booked", "live", "offline"]),
  attention: z.boolean(),
  currentBooking: bookingSchema.nullable(),
  upcomingBooking: bookingSchema.nullable(),
  sessionEndsAt: isoInstant.nullable(),
  serverNow: isoInstant,
  billTotal: moneySchema.nullable(),
});
export const liveFloorSchema = z.object({ at: isoInstant, stations: z.array(liveFloorStationSchema) });
export type LiveFloor = z.infer<typeof liveFloorSchema>;

export const CALENDAR_EVENT_TYPES = [
  "booking",
  "session",
  "hold",
  "membership_start",
  "membership_expiry",
  "membership_renewal",
  "maintenance",
  "holiday",
  "closure",
] as const;
export const calendarEventSchema = z.object({
  id: z.string(),
  type: z.enum(CALENDAR_EVENT_TYPES),
  start: isoInstant,
  end: isoInstant,
  resourceId: z.string().nullable(),
  status: z.string(),
  entityId: z.string(),
  title: z.string(),
});
export type CalendarEvent = z.infer<typeof calendarEventSchema>;
export const calendarSchema = z.object({ events: z.array(calendarEventSchema) });

// ---------- customers, memberships ----------
export const customerMembershipSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  customerId: z.string(),
  planVersionId: z.string(),
  planName: z.string(),
  status: z.enum(["upcoming", "active", "expired", "cancelled", "pending_payment"]),
  startAt: isoInstant,
  /** Null: the term has no end (the contract allows it). */
  endAt: isoInstant.nullable(),
  /** Not in the published membership DTOs (included minutes are not supported by the backend, B-010): only the mock provides them. */
  includedMinutes: z.number().int().optional(),
  redeemedMinutes: z.number().int().optional(),
  autopayConsent: z.enum(["none", "granted", "revoked"]),
  /** Not in the published DTOs: only the mock provides it. */
  renewalCancelled: z.boolean().optional(),
});
export type CustomerMembership = z.infer<typeof customerMembershipSchema>;

export const rewardBalanceSchema = z.object({
  availableMinutes: z.number().int(),
  reservedMinutes: z.number().int(),
  expiringMinutes: z.number().int(),
  progressMinutes: z.number().int(),
  thresholdMinutes: z.number().int(),
});
export const ledgerEntrySchema = z.object({
  id: z.string(),
  at: isoInstant,
  kind: z.enum(["earned", "reserved", "consumed", "forfeited", "released", "expired"]),
  minutes: z.number().int(),
  bookingId: z.string().nullable(),
  note: z.string().nullable(),
});
export const planPreviewSchema = z.object({
  eligible: z.boolean(),
  explanation: z.string(),
  appliedRuleIds: z.array(z.string()),
  rejectedRules: z.array(z.object({ ruleId: z.string(), reason: z.string() })).default([]),
});

// ---------- payments, refunds, closing, reports ----------
export const refundSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  paymentId: z.string(),
  status: z.enum(["requested", "processing", "processed", "failed"]),
  amount: moneySchema,
  reason: z.string(),
  createdAt: isoInstant,
});
export type Refund = z.infer<typeof refundSchema>;

export const paymentOrderSchema = z.object({
  payment: paymentSchema,
  providerOrderId: z.string().nullable(),
});

export const dailyClosingPreviewSchema = z.object({
  date: localDate,
  expectedCash: moneySchema,
  expectedUpi: moneySchema,
  expectedRazorpay: moneySchema,
  unresolvedCases: z.number().int(),
  closed: z.boolean(),
  version: z.number().int(),
});
export const dailyClosingResultSchema = z.object({
  date: localDate,
  expectedCash: moneySchema,
  actualCash: moneySchema,
  difference: moneySchema,
  version: z.number().int(),
});

export const reportSchema = z.object({
  type: z.string(),
  from: localDate,
  to: localDate,
  summary: z.record(z.string(), z.union([z.string(), z.number(), moneySchema])),
  series: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
});
export type Report = z.infer<typeof reportSchema>;

export const exportJobSchema = z.object({
  id: z.string(),
  type: z.string(),
  format: z.enum(["csv", "xlsx"]),
  status: z.enum(["queued", "running", "succeeded", "failed"]),
  downloadUrl: z.string().nullable(),
  expiresAt: isoInstant.nullable(),
});
export type ExportJob = z.infer<typeof exportJobSchema>;

export const auditEntrySchema = z.object({
  id: z.string(),
  at: isoInstant,
  actor: z.string(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  reason: z.string().nullable(),
  correlationId: z.string(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const jobsStatusSchema = z.object({
  jobs: z.array(
    z.object({
      name: z.string(),
      state: z.enum(["queued", "running", "succeeded", "retry", "dead"]),
      lastRunAt: isoInstant.nullable(),
    }),
  ),
});
export const backupsStatusSchema = z.object({
  lastBackupAt: isoInstant.nullable(),
  state: z.enum(["ok", "stale", "failed"]),
});

// ---------- versioned configuration (policies, pricing, schedule) ----------
export const CONFIG_KINDS = ["policies", "pricing", "schedule"] as const;
export type ConfigKind = (typeof CONFIG_KINDS)[number];

export const configDocSchema = z.object({
  kind: z.enum(CONFIG_KINDS),
  version: z.number().int(),
  /** Null when nothing has been published yet (the backend then applies its own defaults). */
  publishedAt: isoInstant.nullable(),
  values: z.record(z.string(), z.unknown()),
  /** UI values the backend contract cannot express. Screens hide those inputs. Absent for the mock. */
  unsupported: z.array(z.string()).optional(),
});
export type ConfigDoc = z.infer<typeof configDocSchema>;

export const configPreviewSchema = z.object({
  affectedBookingIds: z.array(z.string()),
  validationErrors: z.array(z.object({ path: z.string(), message: z.string() })),
});
