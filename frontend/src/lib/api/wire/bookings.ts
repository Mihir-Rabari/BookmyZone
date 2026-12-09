/**
 * Mappers of the wire adapter for bookings, attention, live floor, calendar, availability and quotes.
 * UI model on one side, published DTOs (BookingDto, AttentionCaseDto, LiveFloorDto, ...) on the other.
 * Names (customer, station, game) are not part of the booking DTO: they come from lookups the caller
 * builds with the catalog endpoints, and a failed lookup shows an explicit "unavailable" text.
 * Fields the DTO does not carry stay absent; nothing is invented (BLOCKERS B-006).
 */
export type Json = Record<string, unknown>;
const PAYMENT_STATUSES = ["paid", "part_paid", "unpaid", "nothing_due", "awaiting_confirmation"] as const;
/** The server's payment.status; an older server without it falls back to what `confirmed` implies. */
const paymentStatusOf = (p: Json): (typeof PAYMENT_STATUSES)[number] => (PAYMENT_STATUSES as readonly unknown[]).includes(p.status) ? (p.status as (typeof PAYMENT_STATUSES)[number]) : p.confirmed === true ? "paid" : "awaiting_confirmation";
export const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
export const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);
const nullableStr = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown, fallback = 0) => (typeof v === "number" ? v : fallback);
export const arr = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : []);

export const CUSTOMER_UNAVAILABLE = "Customer name unavailable";
export const STATION_UNAVAILABLE = "Station name unavailable";
export const GAME_UNAVAILABLE = "Game name unavailable";
export const NO_BOOKING = "Not linked to a booking";

/** Name lookups gathered by the caller. Missing ids fall back to the texts above. */
export interface Lookups {
  customers: Map<string, string>;
  stations: Map<string, { label: string; typeId: string | null }>;
  stationTypes: Map<string, string>;
  games: Map<string, string>;
  accessories?: Map<string, string>;
}
export const emptyLookups = (): Lookups => ({ customers: new Map(), stations: new Map(), stationTypes: new Map(), games: new Map(), accessories: new Map() });

/** Query keys the bookings list accepts; others (for example `q`) are not part of the contract and are dropped. */
const BOOKING_QUERY = new Set(["from", "to", "state", "customerId", "stationId", "cursor", "limit"]);
export function bookingQuery(q: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(q ?? {})) if (BOOKING_QUERY.has(k) && v !== undefined && v !== "") out[k] = v as string | number | boolean;
  return out;
}

const minutesBetween = (a: string, b: string) => Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000));

/** BookingDto to the UI booking. */
export function bookingToUi(w: Json, L: Lookups): Json {
  const original = isObj(w.original) ? w.original : {};
  const current = isObj(w.current) ? w.current : {};
  const shifts = arr(w.shifts);
  const lastShift = shifts[shifts.length - 1];
  const payment = isObj(w.payment) ? w.payment : null;
  const station = L.stations.get(str(w.stationId));
  const gameId = nullableStr(w.gameId);
  return {
    id: w.id,
    version: w.version,
    state: w.state,
    customerId: w.customerId,
    customerName: L.customers.get(str(w.customerId)) ?? CUSTOMER_UNAVAILABLE,
    stationId: w.stationId,
    stationName: station?.label ?? STATION_UNAVAILABLE,
    gameId,
    gameName: gameId ? (L.games.get(gameId) ?? GAME_UNAVAILABLE) : w.gameChoice === "other" ? "Other" : null,
    gameChoice: w.gameChoice === "other" ? "other" : null,
    accessoryId: nullableStr(w.accessoryId),
    accessoryNames: (Array.isArray(w.accessoryIds) && w.accessoryIds.length ? (w.accessoryIds as unknown[]).map(String) : nullableStr(w.accessoryId) ? [str(w.accessoryId)] : []).map((id) => L.accessories?.get(id) ?? "Accessory unavailable"),
    players: w.players,
    originalStartAt: original.startAt,
    originalEndAt: original.endAt,
    currentStartAt: current.startAt,
    currentEndAt: current.endAt,
    durationMinutes: w.reservedMinutes,
    total: isObj(w.total) ? w.total : null,
    ...(isObj(w.billed) ? { billed: w.billed } : {}),
    shiftUid: lastShift ? str(lastShift.id) : null,
    ...(typeof w.includedMinutes === "number" ? { includedMinutes: w.includedMinutes } : {}),
    ...(typeof w.rewardMinutes === "number" ? { rewardMinutes: w.rewardMinutes } : {}),
    requiresCheckinCode: w.requiresCheckinCode === true,
    due: isObj(w.due) ? w.due : null,
    ...(payment && isObj(payment.captured) && isObj(payment.refunded) ? { paid: { captured: payment.captured, refunded: payment.refunded } } : {}),
    ...(payment && typeof payment.confirmed === "boolean" ? { payment: { confirmed: payment.confirmed, status: paymentStatusOf(payment), utr: nullableStr(payment.utr), note: nullableStr(payment.note), claimedUtr: nullableStr(payment.claimedUtr), method: payment.method === "cash" || payment.method === "upi" ? payment.method : null } } : {}),
    reference: str(w.reference),
    permittedActions: Array.isArray(w.permittedActions) ? w.permittedActions : [],
  };
}

/** The session summary on a booking to a UI session record. */
export function bookingSessionToUi(w: Json, L: Lookups): Json | null {
  const s = isObj(w.session) ? w.session : null;
  if (!s) return null;
  // Only a recorded actual start counts: arrival and the booked start are different facts.
  const startedAt = nullableStr(s.actualStartAt);
  const endedAt = nullableStr(s.actualEndAt);
  return {
    id: s.id,
    version: s.version,
    bookingId: w.id,
    stationId: w.stationId,
    stationName: L.stations.get(str(w.stationId))?.label ?? STATION_UNAVAILABLE,
    customerName: L.customers.get(str(w.customerId)) ?? CUSTOMER_UNAVAILABLE,
    state: s.state,
    startedAt,
    endedAt,
    reservedMinutes: num(w.reservedMinutes),
    actualMinutes: endedAt && typeof s.actualStartAt === "string" ? minutesBetween(s.actualStartAt, endedAt) : null,
    earlyStartMinutes: typeof s.earlyStartMinutes === "number" ? s.earlyStartMinutes : null,
  };
}

/** `GET /bookings/{id}` to the UI detail. The contract has no stored quote, allocations or payment rows on a booking: they are null (unavailable), not empty. */
export function bookingDetailToUi(w: Json, L: Lookups): Json {
  return {
    booking: bookingToUi(w, L),
    quote: null,
    allocations: null,
    session: bookingSessionToUi(w, L),
    payments: null,
    shifts: arr(w.shifts).map((s) => ({ shiftUid: s.id, fromStartAt: s.oldStartAt, toStartAt: s.newStartAt, reason: s.reason, at: s.createdAt })),
  };
}

export function bookingCreateToUi(w: Json, L: Lookups): Json {
  const order = isObj(w.paymentOrder) ? w.paymentOrder : null;
  const hold = isObj(w.hold) ? w.hold : null;
  return {
    booking: bookingToUi(w.booking as Json, L),
    hold: hold ? { id: hold.id, expiresAt: hold.expiresAt } : null,
    paymentOrder: order ? { id: order.id, providerOrderId: nullableStr(order.providerOrderId) } : null,
  };
}

/** Result of check-in, shift, adjust arrival, cancel and no-show. */
export function bookingActionToUi(w: Json, L: Lookups): Json {
  const booking = bookingToUi(w.booking as Json, L);
  const refund = isObj(w.refund) ? w.refund : null;
  const outcome = w.outcome === "confirmed" || w.outcome === "recorded_released" ? w.outcome : undefined;
  const refunds = refund ? arr(refund.refunds).map((r) => ({ id: str(r.id), status: str(r.state) })) : [];
  const forfeiture = isObj(w.forfeiture) ? w.forfeiture : null;
  return {
    booking,
    shiftUid: typeof w.shiftUid === "string" ? w.shiftUid : null,
    refund: refund && refunds.length ? { status: str(refund.state, refunds[0]!.status), refunds } : null,
    forfeiture: forfeiture ? { payment: str(forfeiture.payment), reward: str(forfeiture.reward) } : null,
    ...(outcome ? { outcome } : {}),
    ...(typeof w.lostMinutes === "number" ? { lostMinutes: w.lostMinutes } : {}),
  };
}

export function shiftSearchToUi(w: Json): Json {
  const alternatives = arr(w.slots)
    .filter((s) => (s.status === "full" || s.status === "partial") && typeof s.startAt === "string" && typeof s.endAt === "string")
    .map((s) => ({ startAt: s.startAt, endAt: s.endAt, availability: s.status, availableMinutes: num(s.availableMinutes) }));
  return { originalDurationMinutes: num(w.originalDurationMinutes), alternatives };
}

export function cancelPreviewToUi(w: Json): Json {
  const r = isObj(w.rewardImpact) ? w.rewardImpact : null;
  const minutes = r ? num(r.reservedRewardMinutes) : 0;
  let rewardImpact: string | null = null;
  if (r && minutes > 0) rewardImpact = `${num(r.releasableMinutes)} of ${minutes} reward minutes go back to the customer${num(r.expiredMinutes) ? `, ${num(r.expiredMinutes)} expired minutes do not` : ""}.`;
  return { previewId: w.previewId, refund: w.refund, fee: w.fee, rewardImpact, ...(isObj(w.captured) ? { captured: w.captured } : {}) };
}

/** `POST /sessions/{id}/complete` response (session, booking, ledger summary). */
export function sessionCompleteToUi(w: Json, L: Lookups): Json {
  const b = w.booking as Json;
  const ledger = isObj(w.ledger) ? w.ledger : {};
  const parts: string[] = [];
  if (num(ledger.consumedRewardMinutes)) parts.push(`${num(ledger.consumedRewardMinutes)} reward minutes consumed`);
  if (isObj(ledger.consumedIncluded) || typeof ledger.consumedIncluded === "number") parts.push("included minutes consumed");
  if (num(ledger.creditedPaidMinutes)) parts.push(`${num(ledger.creditedPaidMinutes)} paid minutes credited`);
  const session = bookingSessionToUi(b, L) ?? {};
  const st = isObj(w.settlement) ? w.settlement : null;
  const settlement = st ? { settlement: st.settlement, unusedMinutes: num(st.unusedMinutes), playedMinutes: typeof st.playedMinutes === "number" ? st.playedMinutes : null, credit: st.credit, refund: st.refund, documentNumber: nullableStr(st.documentNumber), ...(typeof st.refundState === "string" ? { refundState: st.refundState } : {}) } : null;
  return { session, ledgerOutcome: parts.length ? parts.join(", ") : "No reward or included minutes changed", settlement };
}

// ---------- attention ----------
const ATTENTION_KIND: Record<string, string> = { missed_checkin: "missed_check_in", outstanding_dues: "dues" };
const ATTENTION_LABEL: Record<string, string> = {
  missed_checkin: "Missed check-in",
  late_arrival: "Late arrival",
  overrun: "Overrun",
  payment_mismatch: "Payment mismatch",
  payment_confirmation: "Payment awaiting confirmation",
  membership_upi_unconfirmed: "Membership UPI payment not confirmed",
  membership_expiring: "Membership expiring",
  payment_for_released_booking: "Payment received for a released booking",
  outstanding_dues: "Outstanding dues",
  job_dead: "A background job failed permanently",
  other: "Needs attention",
};

/** AttentionCaseDto to the UI case. `booking` is the linked BookingDto when it could be loaded. */
export function attentionToUi(w: Json, booking: Json | undefined, L: Lookups, membershipCustomer?: string): Json {
  const kind = str(w.kind);
  const linked = typeof w.bookingId === "string";
  const station = booking ? L.stations.get(str(booking.stationId))?.label ?? STATION_UNAVAILABLE : null;
  return {
    id: w.id,
    version: w.version,
    kind: ATTENTION_KIND[kind] ?? kind,
    state: w.state,
    bookingId: nullableStr(w.bookingId),
    membershipId: nullableStr(w.membershipId ?? (w.entityType === "membership" ? w.entityId : null)),
    customerName: booking ? (L.customers.get(str(booking.customerId)) ?? CUSTOMER_UNAVAILABLE) : membershipCustomer ? membershipCustomer : linked ? CUSTOMER_UNAVAILABLE : NO_BOOKING,
    stationName: station,
    openedAt: w.createdAt,
    allocationReleased: booking?.state === "released_attention",
    shiftAllowanceRemaining: booking ? Math.max(0, 1 - num(booking.shiftCount)) : 0,
    summary: str(w.reason) || ATTENTION_LABEL[kind] || kind,
  };
}

const ACTION_TO_WIRE: Record<string, string> = { correct_check_in: "correct_checkin", no_show: "confirm_no_show" };
export const attentionActionToWire = (a: string) => ACTION_TO_WIRE[a] ?? a;

/** `POST /attention/{id}/resolve` response `{case, entity}` to the UI result. */
export function attentionResolveToUi(w: Json, booking: Json | undefined, L: Lookups): Json {
  const entity = isObj(w.entity) ? w.entity : null;
  const b = entity && isObj(entity.booking) ? entity.booking : booking;
  return { case: attentionToUi(w.case as Json, b, L), booking: b ? bookingToUi(b, L) : null };
}

// ---------- live floor ----------
/** LiveFloorDto to the UI floor. `bookings` holds the BookingDtos of every allocation, by id. */
export function liveFloorToUi(w: Json, bookings: Map<string, Json>, L: Lookups): Json {
  const open = arr(w.attention).filter((c) => c.state === "open");
  const attentionBookings = new Set(open.map((c) => str(c.bookingId)).filter(Boolean));
  const at = str(w.at);
  return {
    at,
    showupGraceMinutes: typeof w.showupGraceMinutes === "number" ? w.showupGraceMinutes : 10,
    stations: arr(w.stations).map((s) => {
      const alloc = isObj(s.allocation) ? s.allocation : null;
      const next = isObj(s.next) ? s.next : null;
      const sess = isObj(s.session) ? s.session : null;
      const cur = alloc && typeof alloc.bookingId === "string" ? bookings.get(alloc.bookingId) : undefined;
      const up = next && typeof next.bookingId === "string" ? bookings.get(next.bookingId) : undefined;
      let floorStatus = "available";
      if (s.active === false || (alloc && typeof alloc.maintenanceId === "string")) floorStatus = "offline";
      else if (sess || (cur && cur.state === "live")) floorStatus = "live";
      else if (alloc && alloc.state === "pending_payment") floorStatus = "hold";
      else if (alloc) floorStatus = "booked";
      const typeId = L.stations.get(str(s.stationId))?.typeId;
      return {
        stationId: s.stationId,
        stationName: s.label,
        stationTypeName: (typeId && L.stationTypes.get(typeId)) || "",
        floorStatus,
        attention: Boolean(alloc && attentionBookings.has(str(alloc.bookingId))),
        currentBooking: cur ? bookingToUi(cur, L) : null,
        upcomingBooking: up ? bookingToUi(up, L) : null,
        sessionEndsAt: sess && alloc ? alloc.endAt : null,
        sessionStartedAt: sess ? nullableStr(sess.actualStartAt) : null,
        serverNow: at,
        billTotal: null,
      };
    }),
  };
}

// ---------- calendar ----------
/** Event types the contract serves. The UI offers more; the others are not requested. */
export const CALENDAR_WIRE_TYPES = ["booking", "maintenance"] as const;
export function calendarQuery(types: unknown, stationIds: unknown): { types: string | null; stationIds: string | undefined } {
  const asked = typeof types === "string" && types ? types.split(",") : [...CALENDAR_WIRE_TYPES];
  const served = asked.filter((t) => (CALENDAR_WIRE_TYPES as readonly string[]).includes(t));
  return { types: served.length ? served.join(",") : null, stationIds: typeof stationIds === "string" && stationIds ? stationIds : undefined };
}
export function calendarToUi(w: Json, L: Lookups): Json {
  const events = arr(w.events)
    .filter((e) => typeof e.id === "string" && typeof e.type === "string" && typeof e.start === "string" && typeof e.end === "string" && typeof e.entityId === "string")
    .map((e) => {
      const station = typeof e.resourceId === "string" ? L.stations.get(e.resourceId)?.label : undefined;
      const what = e.type === "maintenance" ? "Maintenance" : "Booking";
      return {
        id: e.id,
        type: e.type,
        start: e.start,
        end: e.end,
        resourceId: nullableStr(e.resourceId),
        status: str(e.status),
        entityId: e.entityId,
        title: `${what}${station ? ` on ${station}` : ""} (${str(e.status).replace(/_/g, " ")})`,
      };
    });
  return { events };
}

// ---------- free stations ----------
/** `POST /stations/free-search` response to the UI model. */
export function freeStationsToUi(w: Json): Json {
  const stations = arr(w.stations)
    .filter((s) => typeof s.stationId === "string" && s.kind !== "bundle")
    .map((s) => ({ id: s.stationId, name: str(s.label), capacity: num(s.maxPlayers, 1), stationTypeId: str(s.typeId), extraStationTypeIds: arr(s.extraTypeIds).map(String) }));
  const bundleEntries = [...arr(w.bundles), ...arr(w.stations).filter((s) => s.kind === "bundle")];
  const bundles = bundleEntries
    .map((b) => ({ id: str(b.bundleId ?? b.id), name: str(b.name ?? b.label), stationIds: Array.isArray(b.stationIds) ? b.stationIds : [], playerCount: num(b.playerCount, 1), allowAccessory: b.allowAccessory !== false }))
    .filter((b) => b.id);
  return { stations, bundles, reason: nullableStr(w.reason) };
}

// ---------- availability and quotes ----------
export function availabilityToUi(w: Json): Json {
  const slots = arr(w.slots)
    .filter((s) => typeof s.stationId === "string" && typeof s.startAt === "string" && typeof s.endAt === "string" && typeof s.status === "string")
    .map((s) => ({ stationId: s.stationId, startAt: s.startAt, endAt: s.endAt, availability: s.status, availableMinutes: num(s.availableMinutes), reasons: Array.isArray(s.reasons) ? s.reasons : [] }));
  return { slots };
}

/** UI quote input to the QuoteRequest. A reward selection becomes `{minutes}`. */
export function quoteToWire(input: Json): Json {
  const out: Json = { ...input };
  const sel = out.rewardSelection;
  if (typeof sel === "string") {
    const minutes = Number(sel);
    if (Number.isInteger(minutes) && minutes > 0) out.rewardSelection = { minutes };
    else delete out.rewardSelection;
  }
  if (out.accessoryId === undefined || out.accessoryId === "") delete out.accessoryId;
  if (!Array.isArray(out.accessoryIds) || out.accessoryIds.length === 0) delete out.accessoryIds;
  if (out.stationId === undefined || out.stationId === "") delete out.stationId;
  if (out.bundleId === undefined || out.bundleId === "") delete out.bundleId;
  return out;
}

export function quoteToUi(w: Json, currency: string): Json {
  const lines = arr(w.lines).map((l) => ({
    label: str(l.description) || str(l.kind) || "Line",
    amount: isObj(l.amount) ? l.amount : { amountMinor: "0", currency },
    ...(typeof l.paidMinutes === "number" ? { paidMinutes: l.paidMinutes } : {}),
    ...(typeof l.rewardMinutes === "number" ? { rewardMinutes: l.rewardMinutes } : {}),
    ...(isObj(l.discount) ? { discount: l.discount } : {}),
  }));
  let includedMinutes = 0;
  for (const b of arr(w.eligibleBenefits)) {
    const inc = isObj(b.included) ? b.included : null;
    if (inc) includedMinutes += num(inc.includedMinutes ?? inc.minutes);
  }
  const benefits: string[] = [];
  for (const b of arr(w.eligibleBenefits)) {
    const disc = isObj(b.membershipDiscount) ? b.membershipDiscount : null;
    if (disc && /[1-9]/.test(str(disc.amountMinor))) benefits.push(`Membership discount ${str(disc.amountMinor)} ${str(disc.currency)} (minor units)`);
    const reward = isObj(b.reward) ? b.reward : null;
    if (reward && num(reward.minutes) > 0) benefits.push(`${num(reward.minutes)} reward minutes`);
    const inc = isObj(b.included) ? b.included : null;
    if (inc && num(inc.includedMinutes ?? inc.minutes) > 0) benefits.push(`${num(inc.includedMinutes ?? inc.minutes)} included membership minutes`);
  }
  const versions: Record<string, string> = {};
  for (const [k, v] of Object.entries(isObj(w.policyVersions) ? w.policyVersions : {})) versions[k] = typeof v === "string" ? v : JSON.stringify(v);
  return { quoteId: w.quoteId, expiresAt: w.expiresAt, lines, total: w.total, eligibleBenefits: benefits, policyVersions: versions, ...(includedMinutes > 0 ? { includedMinutes } : {}) };
}
