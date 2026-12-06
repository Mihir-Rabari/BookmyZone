/**
 * Seed data for the DEV/TEST mock adapter ONLY. Never imported by production code
 * paths (see src/lib/api/index.ts). Values are fictional.
 */
import { money } from "@/lib/formatting";
import type * as S from "../schemas";

export interface MockDb {
  now: () => Date;
  seq: number;
  collections: { [K in S.ResourceKind]: S.ResourceOf<K>[] };
  bookings: S.Booking[];
  quotes: Map<string, S.Quote & { input: S.QuoteInput }>;
  sessions: S.SessionRecord[];
  payments: S.Payment[];
  refunds: S.Refund[];
  attention: S.AttentionCase[];
  shifts: Map<string, S.BookingDetail["shifts"]>;
  previews: Map<string, string>;
  closings: Map<string, S.Money>;
  exports: Map<string, S.ExportJob & { polls: number }>;
  audit: S.AuditEntry[];
  config: Record<S.ConfigKind, S.ConfigDoc>;
  memberships: S.CustomerMembership[];
  idempotency: Map<string, { fingerprint: string; response: unknown }>;
}

const iso = (d: Date) => d.toISOString();
const addMin = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

export function createSeed(now: () => Date): MockDb {
  const t0 = now();
  const hour = new Date(Math.floor(t0.getTime() / 3_600_000) * 3_600_000);
  const base = (name: string, id: string) => ({
    id,
    version: 1,
    name,
    status: "active" as const,
    createdAt: iso(addMin(hour, -60 * 24 * 30)),
    updatedAt: iso(addMin(hour, -60 * 24 * 2)),
  });

  const stationTypes: S.StationType[] = [
    { ...base("Console lounge", "stype-1"), capacity: 4, description: "Console stations for up to four players" },
    { ...base("Gaming PC", "stype-2"), capacity: 1, description: "High refresh PC rigs" },
  ];
  const stations: S.Station[] = [
    { ...base("Console 1", "st-1"), stationTypeId: "stype-1", capacity: 4, online: true },
    { ...base("Console 2", "st-2"), stationTypeId: "stype-1", capacity: 4, online: true },
    { ...base("Console 3", "st-3"), stationTypeId: "stype-1", capacity: 4, online: false },
    { ...base("PC 1", "st-4"), stationTypeId: "stype-2", capacity: 1, online: true },
    { ...base("PC 2", "st-5"), stationTypeId: "stype-2", capacity: 1, online: true },
    { ...base("PC 3", "st-6"), stationTypeId: "stype-2", capacity: 1, online: true },
  ];
  const games: S.Game[] = [
    { ...base("Football Arena", "g-1"), compatibleStationTypeIds: ["stype-1"] },
    { ...base("Kart Racers", "g-2"), compatibleStationTypeIds: ["stype-1", "stype-2"], compatibleAccessoryIds: ["acc-2"] },
    { ...base("Tactical Squad", "g-3"), compatibleStationTypeIds: ["stype-2"] },
  ];
  const accessories: S.Accessory[] = [
    { ...base("Extra controller", "acc-1"), stockTotal: 6, pricingMode: "addon" },
    { ...base("Racing wheel", "acc-2"), stockTotal: 2, pricingMode: "own", compatibleStationTypeIds: ["stype-1"] },
  ];
  const customers: S.Customer[] = [
    ["Asha Kulkarni", "9800000001", "asha@example.test"],
    ["Rohan Mehta", "9800000002", null],
    ["Priya Nair", "9800000003", "priya@example.test"],
    ["Imran Shaikh", "9800000004", null],
  ].map(([name, phone, email], i) => ({
    ...base(name as string, `c-${i + 1}`),
    uid: `BMZ-C${String(i + 1).padStart(4, "0")}`,
    phone: phone as string,
    email: email as string | null,
    defaultPlanName: "Standard (free)",
    totalSpend: money(150_000 * (i + 1)),
    bookingCount: 3 + i,
  }));
  const assetCategories: S.ResourceOf<"asset-categories">[] = [
    base("Consoles", "cat-1"),
    base("Peripherals", "cat-2"),
  ];
  const assets: S.Asset[] = [
    { ...base("Console unit A", "as-1"), categoryId: "cat-1", serialNumber: "SN-1001", condition: "good", warrantyUntil: "2027-06-30" },
    { ...base("Console unit B", "as-2"), categoryId: "cat-1", serialNumber: "SN-1002", condition: "worn", warrantyUntil: null },
    { ...base("Controller set", "as-3"), categoryId: "cat-2", serialNumber: null, condition: "good", warrantyUntil: null },
  ];
  const maintenance: S.MaintenanceRecord[] = [
    {
      ...base("Console 3 repair", "mt-1"),
      stationId: "st-3",
      assetId: null,
      startAt: iso(addMin(hour, -120)),
      endAt: iso(addMin(hour, 60 * 24)),
      note: "Fan replacement",
    },
  ];
  const noPredicate: S.RulePredicate = {
    stationTypeIds: [], stationIds: [], gameIds: [], accessoryIds: [],
    excludeStationIds: [], excludeGameIds: [], excludeAccessoryIds: [], players: null,
  };
  const anyTime: S.MembershipRule["schedule"] = { days: [], startTime: null, endTime: null };
  const plans: S.MembershipPlan[] = [
    {
      ...base("Gold monthly", "plan-1"), price: money(99_900), validityDays: 30, includedMinutes: 600, exclusiveAccess: false, stackable: false, priority: 10, ruleCount: 2, renewable: true,
      rules: [
        { id: "rule-1", name: "Console hours", predicate: { ...noPredicate, stationTypeIds: ["stype-1"] }, schedule: anyTime, effect: { type: "included_minutes", minutes: 600 }, repeatable: true },
        { id: "rule-2", name: "Weekday 10% off", predicate: { ...noPredicate, stationTypeIds: ["stype-1"] }, schedule: { days: [1, 2, 3, 4, 5], startTime: "10:00", endTime: "17:00" }, effect: { type: "percentage_discount", percent: 10 }, repeatable: true },
      ],
    },
    {
      ...base("Premium PC pass", "plan-2"), price: money(199_900), validityDays: 30, includedMinutes: 1200, exclusiveAccess: true, stackable: false, priority: 20, ruleCount: 3, renewable: false,
      rules: [
        { id: "rule-3", name: "PC hours", predicate: { ...noPredicate, stationTypeIds: ["stype-2"] }, schedule: anyTime, effect: { type: "included_minutes", minutes: 1200 }, repeatable: true },
        { id: "rule-4", name: "Solo GTA6 special tariff", predicate: { ...noPredicate, stationTypeIds: ["stype-2"], players: 1, gameIds: ["g-3"] }, schedule: anyTime, effect: { type: "special_tariff", hourlyRateMinor: "5000" }, repeatable: true },
        { id: "rule-5", name: "Earn 1 h per 10 h", predicate: { ...noPredicate, stationTypeIds: ["stype-2"] }, schedule: anyTime, effect: { type: "earn_reward", paidMinutes: 600, rewardMinutes: 60, accumulationDays: 90, expiryDays: 60 }, repeatable: true },
      ],
    },
  ];
  const loyalty: S.LoyaltyProgram[] = [
    { ...base("Play 10 get 1", "loy-1"), periodDays: 90, expiryDays: 60, paidMinutesThreshold: 600, rewardMinutes: 60, rewardGameIds: [], rewardAccessoryIds: [] },
  ];
  const expenses: S.Expense[] = [
    { ...base("Electricity", "ex-1"), category: "utilities", amount: money(1_250_000), incurredOn: iso(hour).slice(0, 10), note: null },
    { ...base("Cleaning supplies", "ex-2"), category: "supplies", amount: money(180_000), incurredOn: iso(hour).slice(0, 10), note: "Monthly" },
  ];

  const mk = (
    id: string,
    state: S.BookingState,
    stationId: string,
    cust: number,
    startOffsetMin: number,
    duration: number,
    method: S.PaymentMethod = "cash",
  ): S.Booking => {
    const st = stations.find((s) => s.id === stationId)!;
    const start = addMin(hour, startOffsetMin);
    return {
      id,
      version: 1,
      state,
      customerId: customers[cust].id,
      customerName: customers[cust].name,
      stationId,
      stationName: st.name,
      gameId: "g-2",
      gameName: "Kart Racers",
      accessoryId: null,
      players: 2,
      originalStartAt: iso(start),
      originalEndAt: iso(addMin(start, duration)),
      currentStartAt: iso(start),
      currentEndAt: iso(addMin(start, duration)),
      durationMinutes: duration,
      total: money((duration / 60) * 20_000),
      paymentMethod: method,
      shiftUid: null,
      permittedActions: [],
    };
  };
  const bookings: S.Booking[] = [
    mk("bk-1", "live", "st-1", 0, -30, 90),
    mk("bk-2", "confirmed", "st-2", 1, 120, 60),
    mk("bk-3", "completed", "st-4", 2, -240, 60, "upi"),
    mk("bk-4", "released_attention", "st-5", 3, -75, 60),
    mk("bk-5", "pending_payment", "st-6", 0, 240, 60, "razorpay"),
    mk("bk-6", "cancelled", "st-1", 1, 300, 60),
  ];

  const sessions: S.SessionRecord[] = [
    { id: "se-1", version: 1, bookingId: "bk-1", stationId: "st-1", stationName: "Console 1", customerName: customers[0].name, state: "live", startedAt: iso(addMin(hour, -30)), endedAt: null, reservedMinutes: 90, actualMinutes: null },
    { id: "se-2", version: 1, bookingId: "bk-3", stationId: "st-4", stationName: "PC 1", customerName: customers[2].name, state: "completed", startedAt: iso(addMin(hour, -240)), endedAt: iso(addMin(hour, -178)), reservedMinutes: 60, actualMinutes: 62 },
  ];
  const payments: S.Payment[] = bookings
    .filter((b) => b.state !== "pending_payment" && b.state !== "cancelled")
    .map((b, i) => ({
      id: `pay-${i + 1}`,
      version: 1,
      bookingId: b.id,
      membershipId: null,
      method: b.paymentMethod ?? "cash",
      status: "captured" as const,
      // bk-1 is a live session with only an advance paid, so the dues views have an open balance.
      amount: b.id === "bk-1" && b.total ? money(BigInt(b.total.amountMinor) / 2n, b.total.currency) : (b.total ?? money(0)),
      refunded: money(0),
      createdAt: b.originalStartAt,
    }));
  const attention: S.AttentionCase[] = [
    {
      id: "att-1",
      version: 1,
      kind: "missed_check_in",
      state: "open",
      bookingId: "bk-4",
      customerName: customers[3].name,
      stationName: "PC 2",
      openedAt: iso(addMin(hour, -50)),
      allocationReleased: true,
      shiftAllowanceRemaining: 1,
      summary: "Customer did not check in within the grace period; allocation released.",
    },
  ];
  const cfg = (kind: S.ConfigKind, values: Record<string, unknown>): S.ConfigDoc => ({
    kind,
    version: 1,
    publishedAt: iso(addMin(hour, -60 * 24 * 10)),
    values,
  });
  const memberships: S.CustomerMembership[] = [
    {
      id: "cm-1",
      version: 1,
      customerId: "c-1",
      planVersionId: "plan-1",
      planName: "Gold monthly",
      status: "active",
      startAt: iso(addMin(hour, -60 * 24 * 5)),
      endAt: iso(addMin(hour, 60 * 24 * 25)),
      includedMinutes: 600,
      redeemedMinutes: 120,
      reservedMinutes: 60,
      autopayConsent: "none",
      renewalPrice: { amountMinor: "99900", currency: "INR" },
      renewalCancelled: false,
    },
  ];

  return {
    now,
    seq: 100,
    collections: {
      customers,
      "station-types": stationTypes,
      stations,
      games,
      accessories,
      assets,
      "asset-categories": assetCategories,
      maintenance,
      "membership-plans": plans,
      "loyalty-programs": loyalty,
      bundles: [],
      "loyalty-pools": [],
      expenses,
    },
    bookings,
    quotes: new Map(),
    sessions,
    payments,
    refunds: [],
    attention,
    shifts: new Map(),
    previews: new Map(),
    closings: new Map(),
    exports: new Map(),
    audit: [],
    memberships,
    config: {
      policies: cfg("policies", { showUpGraceMinutes: 10, shiftAllowance: 1, cancellationFeePercent: 0, holdMinutes: 10 }),
      pricing: cfg("pricing", { ratePerHourMinor: 20000, currency: "INR" }),
      schedule: cfg("schedule", { monday: { windows: [{ open: "10:00", close: "23:00" }] }, sunday: { windows: [{ open: "10:00", close: "23:00" }] } }),
    },
    idempotency: new Map(),
  };
}
