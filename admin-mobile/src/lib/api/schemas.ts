/**
 * Zod schemas of the UI model. The wire adapter (./wire) maps the published DTOs of
 * contracts/openapi.json onto these (wire/domain.test.ts parses every mapped result with them);
 * the invoice, due, invoice settings, report run and autopay schemas at the end mirror their DTOs
 * and pass through unchanged. The mock transport speaks this model directly (dev and tests only).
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
export const roleSchema = z.enum(["owner", "manager"]);
export type Role = z.infer<typeof roleSchema>;

export const sessionSchema = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string(), role: roleSchema }),
  /** May be empty: an authenticated user without venue access gets a "no access" state. */
  venues: z.array(z.object({ id: z.string(), name: z.string(), timezone: z.string() })),
  /** Role per venue id. When absent (mock), `user.role` applies to every venue. */
  venueRoles: z.record(z.string(), roleSchema).optional(),
  mfaVerified: z.boolean(),
  /** True while the account still uses an admin-issued temporary password: only the change-password screen works. */
  mustChangePassword: z.boolean().optional(),
});
export type Session = z.infer<typeof sessionSchema>;

export const loginResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ok"), session: sessionSchema }),
  z.object({ status: z.literal("mfa_required") }),
  /** Signed in with a password but the account has no authenticator app yet (the backend requires one). */
  z.object({ status: z.literal("mfa_enrollment_required") }),
]);
export type LoginResult = z.infer<typeof loginResultSchema>;

/** Better Auth answers a password change with the new token and the user; the UI only needs to know it worked. */
export const changePasswordResultSchema = z.object({}).passthrough();

export const okSchema = z.object({ ok: z.literal(true) });

/**
 * Admin-initiated password reset (U-13), used until a verified email provider is configured.
 * Published: POST /venues/{venueId}/admins/{userId}/password-reset. The server sets a temporary password, signs the
 * administrator out everywhere and returns the password once. It expires at `expiresAt` and the administrator must replace it at first sign-in.
 */
export const adminPasswordResetSchema = z.object({ userId: z.string(), temporaryPassword: z.string().min(1), sessionsRevoked: z.number().int(), expiresAt: z.string() });
export type AdminPasswordReset = z.infer<typeof adminPasswordResetSchema>;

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
  /** Other station types this station also counts as. The type above stays the primary one and prices the station. */
  extraStationTypeIds: z.array(z.string()).optional(),
  capacity: z.number().int(),
  online: z.boolean(),
});
export const gameSchema = resourceBase.extend({
  compatibleStationTypeIds: z.array(z.string()),
  /** addon: priced on top of the station rate. own: has its own price. "free" only appears on records saved before the owner's pricing round. */
  pricingMode: z.enum(["free", "addon", "own"]).optional(),
  /** Accessories the game works with. Empty or absent: any accessory that fits the station. */
  compatibleAccessoryIds: z.array(z.string()).optional(),
  /** Specific stations, when the game is limited to some stations of its types. Empty or absent: every station of the types. */
  compatibleStationIds: z.array(z.string()).optional(),
});
export const accessorySchema = resourceBase.extend({
  compatibleStationIds: z.array(z.string()).optional(),
  stockTotal: z.number().int(),
  /**
   * Station types the accessory can be booked with (the contract stores station ids, `compatibleStationIds`). The backend offers no slot
   * for an accessory on a station outside this list, so an accessory with none cannot be booked. Absent in the mock seed: no restriction.
   */
  compatibleStationTypeIds: z.array(z.string()).optional(),
  pricingMode: z.enum(["free", "addon", "own"]),
});
/** Several stations booked together at one price. */
export const bundleSchema = resourceBase.extend({
  stationIds: z.array(z.string()),
  playerCount: z.number().int(),
  ratePerHourMinor: z.number().int(),
  halfHourPriceMinor: z.number().int().nullable(),
  allowAccessory: z.boolean(),
});
/**
 * A loyalty: paid hours towards a reward. What it covers is a scope: station types, games and accessories (include and exclude lists,
 * an empty include list means no restriction) and a player range. When several loyalties match one booking the highest priority earns.
 */
export const loyaltyPoolSchema = resourceBase.extend({
  thresholdHours: z.number(),
  rewardHours: z.number(),
  repeatsPerMonth: z.number().int().nullable(),
  expiryDays: z.number().int(),
  includedStationTypeIds: z.array(z.string()),
  excludedStationTypeIds: z.array(z.string()),
  includedGameIds: z.array(z.string()),
  excludedGameIds: z.array(z.string()),
  includedAccessoryIds: z.array(z.string()),
  excludedAccessoryIds: z.array(z.string()),
  minPlayers: z.number().int(),
  maxPlayers: z.number().int().nullable(),
  priority: z.number().int(),
  /** Off: stops earning but keeps its settings. */
  active: z.boolean(),
});
/** Another loyalty that can match the same booking as a draft, and which of the two earns where they meet. */
export const poolOverlapSchema = z.object({
  poolId: z.string(),
  name: z.string(),
  priority: z.number().int(),
  resolution: z.enum(["wins", "loses", "tie"]),
  sharedStationTypeIds: z.array(z.string()),
  sharedPlayers: z.object({ min: z.number().int(), max: z.number().int().nullable() }).nullable(),
  sharedGames: z.union([z.literal("any"), z.array(z.string())]),
});
export const poolPreviewSchema = z.object({ overlaps: z.array(poolOverlapSchema), blocking: z.boolean() });
/** What archiving or changing a loyalty touches. */
export const poolImpactSchema = z.object({
  poolId: z.string(),
  name: z.string(),
  month: z.string(),
  customersWithProgress: z.number().int(),
  hoursCountedThisMonth: z.number(),
  customersWithFreeHours: z.number().int(),
  freeHoursAvailable: z.number(),
  bookingsHoldingFreeHours: z.number().int(),
  reservedFreeHours: z.number(),
});
export type PoolOverlap = z.infer<typeof poolOverlapSchema>;
export type PoolPreview = z.infer<typeof poolPreviewSchema>;
export type PoolImpact = z.infer<typeof poolImpactSchema>;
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
  /** Null: the term has no end (the contract allows it for the free default plan). */
  validityDays: z.number().int().nullable(),
  /** Total included minutes of the plan's rules; absent when no rule includes minutes. */
  includedMinutes: z.number().int().optional(),
  isDefault: z.boolean().optional(),
  exclusiveAccess: z.boolean(),
  stackable: z.boolean(),
  priority: z.number().int(),
  ruleCount: z.number().int(),
  renewable: z.boolean().default(false),
  rules: z.array(membershipRuleSchema).default([]),
  /** Wire rules the UI cannot edit (access and unknown shapes). Sent back unchanged on update. Absent for the mock. */
  extraRules: z.array(z.record(z.string(), z.unknown())).optional(),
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
  /** Receipt reference. */
  note: z.string().nullable(),
  /** Published expense DTO: how it was paid. Absent for the mock. */
  method: z.enum(["cash", "upi", "razorpay"]).optional(),
  /** Set when this expense reverses another one. */
  reversalOfId: z.string().nullable().optional(),
  /** False on a real backend: the contract has no expense reversal endpoint (B-007). */
  reversible: z.boolean().optional(),
});

/** Resource collections addressed as /venues/:venueId/<kind>. */
export const resourceSchemas = {
  customers: customerSchema,
  "station-types": stationTypeSchema,
  stations: stationSchema,
  games: gameSchema,
  accessories: accessorySchema,
  bundles: bundleSchema,
  "loyalty-pools": loyaltyPoolSchema,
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
export type Bundle = ResourceOf<"bundles">;
export type LoyaltyPool = ResourceOf<"loyalty-pools">;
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
  /** A station, or a bundle (`bundleId`). Exactly one of the two. */
  stationId: z.string().optional(),
  bundleId: z.string().optional(),
  players: z.number().int().min(1),
  /** A game, or `gameChoice: "other"` ("Other / switch during session": no specific game, plain station rate). */
  gameId: z.string().optional(),
  gameChoice: z.literal("other").optional(),
  accessoryId: z.string().optional(),
  /** Up to the venue's max accessories per booking. */
  accessoryIds: z.array(z.string()).optional(),
  startAt: isoInstant,
  durationMinutes: z.number().int().min(1),
  rewardSelection: z.string().optional(),
  /** Admin walk-in: the start may be right now (no grid or lead time rule). Must match on the quote and the booking. */
  walkIn: z.boolean().optional(),
});
export type QuoteInput = z.infer<typeof quoteInputSchema>;

export const quoteSchema = z.object({
  quoteId: z.string(),
  expiresAt: isoInstant,
  lines: z.array(
    z.object({
      label: z.string(),
      amount: moneySchema,
      /** Published quote line fields (server computed). Absent when the server does not send them. */
      paidMinutes: z.number().int().optional(),
      rewardMinutes: z.number().int().optional(),
      discount: moneySchema.optional(),
    }),
  ),
  total: moneySchema,
  /** Server-computed minutes the quote covers with membership included minutes (published `eligibleBenefits[].included`). */
  includedMinutes: z.number().int().optional(),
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

/** Server `payment.status` of a booking: what the money says, independent of the booking state. */
export const paymentStatusSchema = z.enum(["paid", "part_paid", "unpaid", "nothing_due", "awaiting_confirmation"]);
export type PaymentStatusValue = z.infer<typeof paymentStatusSchema>;

export const bookingSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  state: bookingStateSchema,
  customerId: z.string(),
  customerName: z.string(),
  stationId: z.string(),
  stationName: z.string(),
  /** Null when the booking has no game (the contract allows it). */
  gameId: z.string().nullable(),
  gameName: z.string().nullable(),
  /** "other" when staff or the customer chose Other / switch during session (gameName is then "Other"). */
  gameChoice: z.literal("other").nullable().optional(),
  accessoryId: z.string().nullable(),
  /** Names of every accessory on the booking, in order. */
  accessoryNames: z.array(z.string()).optional(),
  players: z.number().int(),
  originalStartAt: isoInstant,
  originalEndAt: isoInstant,
  currentStartAt: isoInstant,
  currentEndAt: isoInstant,
  durationMinutes: z.number().int(),
  /** Null while the booking has no priced total (the contract allows it). */
  total: moneySchema.nullable(),
  /** Not in the published booking DTO: only the mock provides it. The payments list shows methods. */
  paymentMethod: paymentMethodSchema.optional(),
  shiftUid: z.string().nullable(),
  /** Included and reward minutes applied to the booking. Absent for the mock. */
  includedMinutes: z.number().int().optional(),
  rewardMinutes: z.number().int().optional(),
  /** True for bookings made in the customer app: staff must enter the six digit customer code to check in. */
  requiresCheckinCode: z.boolean().optional(),
  /** Unpaid balance while the session is live (a badge with a Mark collected action, never an attention case). Null/absent when nothing is owed. */
  due: moneySchema.nullable().optional(),
  /** Captured and refunded payments of the booking. Absent for the mock. */
  paid: z.object({ captured: moneySchema, refunded: moneySchema }).optional(),
  reference: z.string().optional(),
  /** Manual UPI confirmation state. `confirmed` is false while the booking waits for an admin to confirm the payment. */
  payment: z.object({
    /** Legacy flag, now based on money: the full billed amount was captured. Prefer `status`. */
    confirmed: z.boolean(),
    /** What the money says, independent of the booking state. */
    status: paymentStatusSchema,
    utr: z.string().nullable(), note: z.string().nullable(),
    /** The reference the customer typed when they booked (not yet checked by staff). */
    claimedUtr: z.string().nullable().optional(),
    /** How the customer chose to pay: cash at the venue or a UPI transfer. */
    method: z.enum(["cash", "upi"]).nullable().optional(),
  }).optional(),
  permittedActions: z.array(z.string()),
  /** The quote total plus every booking charge (extensions, early-end credit): what the booking costs now. `total` is the immutable quote. */
  billed: moneySchema.nullable().optional(),
});
export type Booking = z.infer<typeof bookingSchema>;

export const holdSchema = z.object({ id: z.string(), expiresAt: isoInstant });

/** One entry of the admin holds list: a pending-payment booking's held slot ("booking") or a customer who reached checkout ("checkout"). */
export const holdItemSchema = z.object({
  id: z.string(),
  kind: z.enum(["booking", "checkout"]),
  bookingId: z.string().nullable(),
  bookingReference: z.string().nullable(),
  state: z.string(),
  expiresAt: isoInstant,
  version: z.number().int(),
  /** Checkout holds only. */
  quoteId: z.string().optional(),
  customerId: z.string().optional(),
  customerName: z.string().optional(),
  stationId: z.string().optional(),
  stationLabel: z.string().optional(),
  bundleName: z.string().nullable().optional(),
  startAt: isoInstant.optional(),
  endAt: isoInstant.optional(),
  total: moneySchema.optional(),
});
export type HoldItem = z.infer<typeof holdItemSchema>;
export const holdListSchema = z.object({ items: z.array(holdItemSchema), nextCursor: z.string().nullable(), serverNow: isoInstant });
export type HoldList = z.infer<typeof holdListSchema>;

export const paymentSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  bookingId: z.string().nullable(),
  membershipId: z.string().nullable(),
  method: paymentMethodSchema,
  status: z.enum(["created", "pending", "captured", "failed", "partial_refund", "refunded", "voided"]),
  amount: moneySchema,
  refunded: moneySchema,
  createdAt: isoInstant,
  /** Ledger details the server adds to the payments list. Absent on payments from other endpoints. */
  bookingReference: z.string().nullable().optional(),
  customerName: z.string().nullable().optional(),
  customerPhone: z.string().nullable().optional(),
  source: z.enum(["booking", "membership", "other"]).optional(),
  utr: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  capturedAt: isoInstant.nullable().optional(),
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
  /** Null when the session has no recorded actual start. */
  startedAt: isoInstant.nullable(),
  endedAt: isoInstant.nullable(),
  reservedMinutes: z.number().int(),
  actualMinutes: z.number().int().nullable(),
  /** Minutes the session started before its booked start (the booking moved). Absent or null otherwise. */
  earlyStartMinutes: z.number().int().nullable().optional(),
  /** Unpaid balance of a live session. Null/absent when nothing is owed. */
  due: moneySchema.nullable().optional(),
});
export type SessionRecord = z.infer<typeof sessionRecordSchema>;

export const bookingDetailSchema = z.object({
  booking: bookingSchema,
  quote: quoteSchema.nullable(),
  /** Null when the API does not provide allocations for a booking (the published contract does not). */
  allocations: z
    .array(z.object({ id: z.string(), stationId: z.string(), startAt: isoInstant, endAt: isoInstant, active: z.boolean() }))
    .nullable(),
  session: sessionRecordSchema.nullable(),
  /** Null when the API does not provide payment rows for a booking (the published contract has a summary only). */
  payments: z.array(paymentSchema).nullable(),
  shifts: z.array(
    z.object({ shiftUid: z.string(), fromStartAt: isoInstant, toStartAt: isoInstant, reason: z.string(), at: isoInstant }),
  ),
});
export type BookingDetail = z.infer<typeof bookingDetailSchema>;

export const bookingCreateInputSchema = z.object({
  quoteId: z.string(),
  paymentMethod: paymentMethodSchema,
  expectedQuoteTotal: moneySchema,
  walkIn: z.boolean().optional(),
  /** U-9, published contract: cash only, amount taken now (at most the total). Omitted means the full total; the rest becomes a due. */
  amountPaidMinor: z.string().regex(/^\d+$/).optional(),
  /** UPI desk bookings: the bank reference staff read off the transfer. The payment is then confirmed at create. */
  utr: z.string().optional(),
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
  /** Captured amount the refund is computed from. Absent for the mock. */
  captured: moneySchema.optional(),
});

export const bookingActionResultSchema = z.object({
  booking: bookingSchema,
  shiftUid: z.string().nullable().optional(),
  /** Overall refund state and every refund the action created. */
  refund: z.object({ status: z.string(), refunds: z.array(z.object({ id: z.string(), status: z.string() })) }).nullable().optional(),
  forfeiture: z.union([moneySchema, z.object({ payment: z.string(), reward: z.string().optional() })]).nullable().optional(),
  /** Payment confirmation only: `recorded_released` means the UTR was saved but the booking had already been released. */
  outcome: z.enum(["confirmed", "recorded_released"]).optional(),
  /** Check-in only: minutes of the purchased time that could not be given because the next booking starts first (0 or absent when the full time fits). */
  lostMinutes: z.number().int().optional(),
});

/** How the unused time of an early end was settled (absent or null for keep_full). */
export const sessionSettlementSchema = z.object({
  settlement: z.enum(["keep_full", "credit_unused", "refund_unused"]),
  unusedMinutes: z.number().int(),
  playedMinutes: z.number().int().nullable().optional(),
  credit: moneySchema,
  refund: moneySchema.optional(),
  documentNumber: z.string().nullable().optional(),
  refundState: z.enum(["processed", "processing", "failed"]).optional(),
});
export type SessionSettlement = z.infer<typeof sessionSettlementSchema>;
export const SETTLEMENTS = ["keep_full", "credit_unused", "refund_unused"] as const;
export type Settlement = (typeof SETTLEMENTS)[number];

export const sessionCompleteResultSchema = z.object({
  session: sessionRecordSchema,
  ledgerOutcome: z.string(),
  settlement: sessionSettlementSchema.nullable().optional(),
});

/** What extending a running session would cost and where it stops: price, the time the station is free until and the longest possible extension. */
export const extendPreviewSchema = z.object({
  sessionId: z.string(),
  currentEndAt: isoInstant,
  newEndAt: isoInstant.nullable(),
  minutes: z.number().int().nullable(),
  stepMinutes: z.number().int(),
  minMinutes: z.number().int(),
  maxMinutes: z.number().int(),
  /** Lengths (in minutes) that can be priced and are free right now. */
  allowedMinutes: z.array(z.number().int()),
  freeUntil: isoInstant.nullable(),
  price: moneySchema.nullable(),
  /** Membership benefits applied to the extra time: the tariff price, the discount and the included minutes. */
  benefits: z.object({ listPrice: moneySchema, membershipDiscount: moneySchema, includedMinutes: z.number().int() }).nullable().optional(),
  available: z.boolean(),
  conflict: z.object({ code: z.string(), message: z.string() }).passthrough().nullable(),
});
export type ExtendPreview = z.infer<typeof extendPreviewSchema>;

export const sessionExtendResultSchema = z.object({
  charge: z.object({ id: z.string(), minutes: z.number().int(), amount: moneySchema, newEndAt: isoInstant, documentNumber: z.string().nullable().optional() }),
  replayed: z.boolean().optional(),
});

/** The game of a booking as the server describes it: a catalogue game, "other" (plain station rate) or none. */
export const gameRefSchema = z.object({ kind: z.enum(["game", "other", "none"]), id: z.string().nullable(), name: z.string().nullable() });

/** What changing the game of a running session would bill: the rate difference for the time still ahead (minutes already played keep the old rate). */
export const changeGamePreviewSchema = z.object({
  sessionId: z.string(),
  bookingId: z.string(),
  from: gameRefSchema,
  to: gameRefSchema,
  remainingMinutes: z.number().int(),
  pricedMinutes: z.number().int(),
  fromPrice: moneySchema,
  toPrice: moneySchema,
  /** Positive: a supplementary invoice. Negative: a credit note. Zero: the game changes and nothing is billed. */
  difference: moneySchema,
  documentKind: z.enum(["supplementary_invoice", "credit_note"]).nullable(),
});
export type ChangeGamePreview = z.infer<typeof changeGamePreviewSchema>;

export const sessionChangeGameResultSchema = z.object({
  /** Null when the rate is the same: the game changed and nothing was billed. */
  charge: z.object({ id: z.string(), minutes: z.number().int(), amount: moneySchema, documentNumber: z.string().nullable().optional() }).nullable(),
  change: z.object({ from: gameRefSchema.nullable(), to: gameRefSchema.nullable() }).passthrough(),
  replayed: z.boolean().optional(),
});
export type ChangeGameInput = { gameId?: string; gameChoice?: "other"; otherGameName?: string; reason?: string };

/** Played and unused minutes of an early end and the credit / refund of each settlement option. */
export const endPreviewSchema = z.object({
  sessionId: z.string(),
  actualEndAt: isoInstant,
  reservedMinutes: z.number().int(),
  playedMinutes: z.number().int(),
  unusedMinutes: z.number().int(),
  billed: moneySchema,
  paid: moneySchema,
  options: z.array(z.object({ settlement: z.enum(SETTLEMENTS), credit: moneySchema, refund: moneySchema, billedAfter: moneySchema })),
});
export type EndPreview = z.infer<typeof endPreviewSchema>;

/** Same rule as the backend: 6 to 30 letters or digits (stored upper case). */
export const UTR_PATTERN = /^[A-Za-z0-9]{6,30}$/;
export const confirmPaymentInputSchema = z.object({
  utr: z.string().trim().regex(UTR_PATTERN, "Enter the UTR: 6 to 30 letters or digits, no spaces").or(z.literal("")),
  note: z.string().trim().max(500, "At most 500 characters").optional(),
});
export type ConfirmPaymentInput = z.infer<typeof confirmPaymentInputSchema>;

export const freeStationSearchInputSchema = z.object({
  startAt: isoInstant,
  durationMinutes: z.number().int().min(1),
  stationTypeId: z.string().optional(),
  players: z.number().int().min(1).optional(),
  gameId: z.string().optional(),
  accessoryId: z.string().optional(),
});
export type FreeStationSearchInput = z.infer<typeof freeStationSearchInputSchema>;
export const freeStationSearchResultSchema = z.object({
  stations: z.array(z.object({ id: z.string(), name: z.string(), capacity: z.number().int(), stationTypeId: z.string(), extraStationTypeIds: z.array(z.string()).optional() })),
  /** Bundles whose stations are all free for the window. Listed next to the stations in the wizard. */
  bundles: z.array(z.object({ id: z.string(), name: z.string(), stationIds: z.array(z.string()), playerCount: z.number().int(), allowAccessory: z.boolean().optional() })).optional(),
  reason: z.string().nullable(),
});
export type FreeStationSearchResult = z.infer<typeof freeStationSearchResultSchema>;

export const venuePaymentMethodsSchema = z.object({ paymentMethods: z.array(paymentMethodSchema) });

// ---------- attention ----------
export const attentionCaseSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  kind: z.enum(["missed_check_in", "late_arrival", "overrun", "payment_mismatch", "payment_confirmation", "dues", "job_dead", "membership_upi_unconfirmed", "membership_expiring", "payment_for_released_booking", "other"]),
  state: z.enum(["open", "resolved"]),
  bookingId: z.string().nullable(),
  /** Set for membership cases. */
  membershipId: z.string().nullable().optional(),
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
  "dismiss",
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
  /** When the running session actually started (check-in). Null when no session runs. */
  sessionStartedAt: isoInstant.nullable().default(null),
  serverNow: isoInstant,
  billTotal: moneySchema.nullable(),
});
export const liveFloorSchema = z.object({
  at: isoInstant,
  /** Show-up grace in minutes (how late a customer may arrive before the allocation is released). */
  showupGraceMinutes: z.number().int().nonnegative().default(10),
  stations: z.array(liveFloorStationSchema),
});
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
  status: z.enum(["upcoming", "active", "expired", "cancelled", "pending_payment", "pending_confirmation"]),
  startAt: isoInstant,
  /** Null: the term has no end (the contract allows it). */
  endAt: isoInstant.nullable(),
  /** Derived from the published `plan.rules` (included rules) and `benefitUsage.included` (reserved and used minutes). Absent for plans without included minutes. */
  includedMinutes: z.number().int().optional(),
  redeemedMinutes: z.number().int().optional(),
  /** Held by bookings that have not ended yet (published `benefitUsage.included[].reserved`). */
  reservedMinutes: z.number().int().optional(),
  autopayConsent: z.enum(["none", "granted", "revoked"]),
  /** False while autopay is switched off for the venue (the default). The consent UI is hidden unless this is true. */
  autopayEnabled: z.boolean().optional(),
  /** Alias of `endAt` kept by the server for expiry reminders. */
  expiresAt: isoInstant.nullable().optional(),
  /** True when the term ends today in the venue timezone. */
  expiringToday: z.boolean().optional(),
  /** Not in the published DTOs: only the mock provides it. */
  renewalCancelled: z.boolean().optional(),
  /**
   * The price the customer agreed to for autopay (`autopayConsent.consentedPrice` of the membership detail, returned
   * by the service but not declared in the OpenAPI document) and the current plan price the next renewal would charge
   * (`membership-plans/{id}.priceMinor`). When the renewal price is higher, autopay needs fresh consent (U-3).
   */
  consentedRenewalPrice: moneySchema.optional(),
  /** False when the plan is not renewable (ADR-016): renewal and autopay consent are refused by the server. Unknown when absent. */
  planRenewable: z.boolean().optional(),
  renewalPrice: moneySchema.optional(),
});
export type CustomerMembership = z.infer<typeof customerMembershipSchema>;

export const rewardBalanceSchema = z.object({
  availableMinutes: z.number().int(),
  reservedMinutes: z.number().int(),
  /** Not in the published rewards DTO: only the mock provides these three. */
  expiringMinutes: z.number().int().optional(),
  progressMinutes: z.number().int().optional(),
  thresholdMinutes: z.number().int().optional(),
});
export const ledgerEntrySchema = z.object({
  id: z.string(),
  at: isoInstant,
  kind: z.enum(["earned", "reserved", "consumed", "forfeited", "released", "expired", "adjusted"]),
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
  /** UPI and Razorpay captured that day (settled outside the till, not counted). */
  onlineCaptured: moneySchema,
  /** Cash movements behind the expected cash. Absent for the mock. */
  cashCaptured: moneySchema.optional(),
  cashRefunded: moneySchema.optional(),
  cashExpenses: moneySchema.optional(),
  /** Open attention cases. */
  unresolvedCases: z.number().int(),
  /** Sessions that are still live. */
  liveSessions: z.number().int().default(0),
  closed: z.boolean(),
  /** Revision a close would create (`expectedVersion` for the close request). */
  version: z.number().int(),
});
export const dailyClosingResultSchema = z.object({
  date: localDate,
  expectedCash: moneySchema,
  actualCash: moneySchema,
  /** Counted minus expected. Negative when cash is short. */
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
  rowCount: z.number().int().nullable().optional(),
  expiresAt: isoInstant.nullable(),
});
export type ExportJob = z.infer<typeof exportJobSchema>;
/** `GET /exports/{id}/download`: the file travels as base64 inside the JSON body. */
export const exportDownloadSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  contentBase64: z.string(),
});
export type ExportDownload = z.infer<typeof exportDownloadSchema>;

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

// ---------- invoices, receipts, dues, invoice settings, report runs, autopay (published DTOs) ----------
export const invoiceKindSchema = z.enum(["invoice", "supplementary_invoice", "receipt", "credit_note"]);
export const invoiceSummarySchema = z.object({
  id: z.string(),
  number: z.string(),
  kind: invoiceKindSchema,
  amount: moneySchema,
  issuedAt: isoInstant,
  customerId: z.string(),
  bookingId: z.string().nullable(),
  membershipId: z.string().nullable(),
  paymentId: z.string().nullable(),
  refundId: z.string().nullable(),
  correctsInvoiceId: z.string().nullable(),
});
export type InvoiceSummary = z.infer<typeof invoiceSummarySchema>;

export const invoiceLineSchema = z.object({
  lineNo: z.number().int(),
  description: z.string(),
  amount: moneySchema,
  net: z.unknown().optional(),
  tax: z.unknown().optional(),
});
/** One payment of a booking, voided ones included. A voided payment keeps its receipt; it just no longer counts as money kept. */
export const bookingPaymentSchema = z.object({
  id: z.string(),
  method: paymentMethodSchema,
  state: z.enum(["created", "pending", "captured", "failed", "voided"]),
  amount: moneySchema,
  utr: z.string().nullable(),
  note: z.string().nullable(),
  capturedAt: isoInstant.nullable(),
  voidedAt: isoInstant.nullable(),
  voidReason: z.string().nullable(),
  version: z.number().int(),
  receiptId: z.string().nullable(),
  receiptNumber: z.string().nullable(),
  /** True for a captured cash or UPI payment with no refund. */
  voidable: z.boolean(),
});
export type BookingPayment = z.infer<typeof bookingPaymentSchema>;

export const invoiceDocumentSchema = invoiceSummarySchema.extend({
  /** Invoices only: how it was paid, composed when read (the issued snapshot never changes). Null or absent on receipts and credit notes. */
  payments: z.array(bookingPaymentSchema).nullable().optional(),
  paid: moneySchema.nullable().optional(),
  balanceDue: moneySchema.nullable().optional(),
  paymentsAsOf: isoInstant.nullable().optional(),
  customer: z.object({ id: z.string(), displayName: z.string() }),
  lines: z.array(invoiceLineSchema),
  total: moneySchema,
  tax: z.unknown().nullable(),
  taxInclusive: z.boolean(),
  reason: z.string().nullable(),
  reference: z.string().nullable(),
  relatedInvoiceNumber: z.string().nullable(),
  printable: z.object({ contentType: z.string(), text: z.string() }),
  venue: z.object({ name: z.string(), taxRegistrationNumber: z.string().nullable() }),
});
export type InvoiceDocument = z.infer<typeof invoiceDocumentSchema>;

export const voidPaymentResultSchema = z.object({ replayed: z.boolean(), payment: z.object({ id: z.string(), state: z.string(), voidedAt: isoInstant.nullable(), voidReason: z.string().nullable() }), balance: z.object({ due: moneySchema }) });
export type VoidPaymentResult = z.infer<typeof voidPaymentResultSchema>;

export const balanceSchema = z.object({ billed: moneySchema, paid: moneySchema, credited: moneySchema, due: moneySchema });
export const bookingInvoiceSchema = z.object({
  bookingId: z.string(),
  invoice: invoiceDocumentSchema.nullable(),
  /** Invoices of extra time added to a running session. Absent on older servers. */
  supplementaryInvoices: z.array(invoiceDocumentSchema).default([]),
  receipts: z.array(invoiceDocumentSchema),
  creditNotes: z.array(invoiceDocumentSchema),
  payments: z.array(bookingPaymentSchema),
  balance: balanceSchema,
});
export type BookingInvoice = z.infer<typeof bookingInvoiceSchema>;

export const dueItemSchema = z.object({
  bookingId: z.string(),
  bookingReference: z.string(),
  customerId: z.string(),
  customerName: z.string(),
  scheduledStartAt: isoInstant,
  state: z.string(),
  billed: moneySchema,
  paid: moneySchema,
  credited: moneySchema,
  due: moneySchema,
  /** Published: `unpaid` when nothing was paid yet, `partially_paid` otherwise. */
  paymentStatus: z.enum(["unpaid", "partially_paid"]),
});
export const duesSchema = z.object({
  count: z.number().int(),
  totalDue: moneySchema,
  items: z.array(dueItemSchema),
  nextCursor: z.string().nullable(),
});
/** Cash collection against a customer's dues (POST /customers/{id}/dues/collect). Oldest dues are settled first. */
export const duesCollectionSchema = z.object({
  customerId: z.string(),
  collected: moneySchema,
  remainingDue: moneySchema,
  allocations: z.array(
    z.object({
      bookingId: z.string(),
      bookingReference: z.string(),
      paymentId: z.string(),
      amount: moneySchema,
      dueAfter: moneySchema,
      receiptId: z.string().nullable().optional(),
      receiptNumber: z.string().nullable().optional(),
    }),
  ),
});
export type DuesCollection = z.infer<typeof duesCollectionSchema>;
/** Cash collected against one booking (POST /bookings/{id}/payments/cash). */
export const bookingCollectionSchema = z.object({ receiptNumber: z.string().nullable().optional(), balance: z.object({ due: moneySchema }) });
export type BookingCollection = z.infer<typeof bookingCollectionSchema>;
export type Dues = z.infer<typeof duesSchema>;
export type DueItem = z.infer<typeof dueItemSchema>;

export const invoiceSettingsSchema = z.object({
  version: z.number().int(),
  /** Basis points, null when no tax is charged. */
  taxRateBps: z.number().int().nullable(),
  taxRegistrationNumber: z.string().nullable(),
  /** First month of the invoice number year, 1 to 12. */
  yearStartMonth: z.number().int(),
  /** U-8 (published). Never prefilled. Prices are always tax inclusive today. */
  taxInclusive: z.boolean(),
  /** Two digit GST state code. */
  taxPlaceOfSupply: z.string().nullable(),
  taxHsnSac: z.string().nullable(),
  taxHsnSacMembership: z.string().nullable(),
  /** Fields still missing while a rate is set. Informational. */
  taxWarnings: z.array(z.string()),
});
export type InvoiceSettings = z.infer<typeof invoiceSettingsSchema>;

export const reportRunSchema = z.object({
  id: z.string(),
  reportType: z.string(),
  businessDate: localDate,
  revision: z.number().int(),
  status: z.enum(["queued", "running", "succeeded", "failed"]),
  rowCount: z.number().int().nullable(),
  checksum: z.string().nullable(),
  createdAt: isoInstant,
});
export type ReportRun = z.infer<typeof reportRunSchema>;
export const reportRunDetailSchema = reportRunSchema.extend({
  latestRevision: z.number().int(),
  content: z.record(z.string(), z.unknown()).nullable(),
});
export type ReportRunDetail = z.infer<typeof reportRunDetailSchema>;

export const autopayChargeSchema = z.object({
  id: z.string(),
  state: z.enum(["requested", "charging", "succeeded", "failed", "skipped"]),
  amount: moneySchema,
  attempts: z.number().int(),
  periodStart: isoInstant,
  failureReason: z.string().nullable(),
  paymentId: z.string().nullable(),
  newMembershipId: z.string().nullable(),
  createdAt: isoInstant,
});
export const membershipAutopaySchema = z.object({
  membershipId: z.string(),
  autopayActive: z.boolean(),
  consent: z.object({ id: z.string(), revokedAt: isoInstant.nullable() }).nullable(),
  items: z.array(autopayChargeSchema),
});
export type MembershipAutopay = z.infer<typeof membershipAutopaySchema>;
