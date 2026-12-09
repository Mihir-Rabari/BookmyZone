import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import * as S from "../schemas";
import type { Transport, TransportRequest } from "../transport";
import { createWireTransport } from "./index";
import { predicateToUi, predicateToWire, ruleToUi, ruleToWire } from "./programs";

/**
 * Mappers for bookings, floor, finance and programs. Every fixture is first validated against the
 * published OpenAPI response (where the document publishes one), the mapped result is parsed with the
 * UI zod schema, and request bodies are validated against the published request schema. Responses the
 * document leaves open (`additionalProperties: true`) use fixtures copied from the backend services
 * (bmz-backend backend/src/modules/*), noted per test.
 */
type Spec = { paths: Record<string, Record<string, Op>>; components: object };
type Op = { requestBody?: { content: { "application/json": { schema: object } } }; responses: Record<string, { content?: { "application/json": { schema: object } } }>; parameters?: { name: string }[] };
const spec = JSON.parse(readFileSync(resolve(__dirname, "../../../../contracts/openapi.json"), "utf8")) as Spec;
const ajv = addFormats(new Ajv({ strict: false, allErrors: true }));
const VENUE = "6f1c2a3e-1111-4222-8333-444455556666";
const ID = "11111111-2222-4333-8444-555555555555";
const ID2 = "22222222-2222-4333-8444-555555555555";
const T = "2026-03-01T10:00:00.000Z";
const T2 = "2026-03-01T11:00:00.000Z";
const inr = (n: number | string) => ({ amountMinor: String(n), currency: "INR" });

const op = (method: string, path: string): Op => {
  const o = spec.paths[`/api/v1/admin/venues/{venueId}/${path}`]?.[method];
  if (!o) throw new Error(`not in spec: ${method} ${path}`);
  return o;
};
const respSchema = (method: string, path: string) => {
  const r = op(method, path).responses;
  return (r["200"] ?? r["201"] ?? r["202"]).content!["application/json"].schema;
};
const reqSchema = (method: string, path: string) => op(method, path).requestBody!.content["application/json"].schema;
const check = (schema: object, v: unknown) => {
  const fn = ajv.compile({ ...schema, components: spec.components });
  fn(v);
  return fn.errors;
};
/**
 * Differences between a fixture that mirrors what the backend service sends and the published response
 * schema (`additionalProperties: false` rejects fields the service really returns). Reported as BLOCKERS B-011.
 * Returned as `<keyword>:<path or property>` so a test can pin the exact set and fail when the backend fixes it.
 */
const driftOf = (schema: object, v: unknown): string[] =>
  (check(schema, v) ?? []).map((e) => `${e.keyword}:${e.keyword === "additionalProperties" ? (e.params as { additionalProperty: string }).additionalProperty : e.instancePath}`).sort();
const ui = (rest: string) => `/api/v1/venues/${VENUE}/${rest}`;
const wirePath = (rest: string) => `/api/v1/admin/venues/${VENUE}/${rest}`;

type Responder = (r: TransportRequest) => unknown;
function recorder(respond: Responder) {
  const calls: TransportRequest[] = [];
  const t: Transport = {
    async request(r) {
      calls.push(r);
      return respond(r);
    },
  };
  return { calls, wire: createWireTransport(t) };
}

const VENUES = { items: [{ id: VENUE, orgId: ID, name: "Zone", timezone: "Asia/Kolkata", currency: "INR" }], nextCursor: null };
const STATION = { id: ID, version: 1, label: "Console 1", typeId: ID2, maxPlayers: 4, active: true, createdAt: T, updatedAt: T };
const STATION_TYPE = { id: ID2, version: 1, name: "Console lounge", description: null, active: true, createdAt: T, updatedAt: T };
const GAME = { id: ID, version: 1, name: "Kart Racers", pricingMode: "free", compatibleStationIds: [ID], active: true, createdAt: T, updatedAt: T };
const CUSTOMER = { id: ID, version: 1, displayName: "Asha", phone: "+911234567890", createdAt: T, updatedAt: T };

/** Answers the catalog lookups the booking mappers make, then defers to `main`. */
const withLookups = (main: Responder): Responder => (r) => {
  const p = r.path.replace(`/api/v1/admin/venues/${VENUE}`, "");
  if (r.path === "/api/v1/admin/venues") return VENUES;
  if (r.method === "GET" && p === "/stations") return { items: [STATION], nextCursor: null };
  if (r.method === "GET" && p === "/station-types") return { items: [STATION_TYPE], nextCursor: null };
  if (r.method === "GET" && p === "/games") return { items: [GAME], nextCursor: null };
  if (r.method === "GET" && p.startsWith("/customers/")) return CUSTOMER;
  return main(r);
};

const BOOKING = {
  id: ID, reference: "BMZ-1", state: "confirmed", version: 3, walkIn: false, customerId: ID, stationId: ID, gameId: ID, gameChoice: null, accessoryId: null, players: 2,
  original: { startAt: T, endAt: T2 }, current: { startAt: "2026-03-01T10:30:00.000Z", endAt: "2026-03-01T11:30:00.000Z" }, reservedMinutes: 60, quoteId: ID, total: inr(30000), billed: inr(30000),
  shiftCount: 1, rewardMinutes: 15, includedMinutes: 30, requiresCheckinCode: false, due: null, payment: { captured: inr(30000), refunded: inr(0), confirmed: true, status: "paid", utr: null, note: null, claimedUtr: null, method: null },
  shifts: [{ id: ID2, oldStartAt: T, newStartAt: "2026-03-01T10:30:00.000Z", reason: "Customer asked", createdAt: T }], adjustments: [], session: null, hold: null,
  permittedActions: ["check_in", "cancel"], createdAt: T, updatedAt: T,
};

describe("bookings", () => {
  it("lists bookings with names from the catalog and keeps contract-only fields", async () => {
    expect(check(respSchema("get", "bookings"), { items: [BOOKING], nextCursor: null })).toBeNull();
    const { wire, calls } = recorder(withLookups(() => ({ items: [BOOKING], nextCursor: "c2" })));
    const page = (await wire.request({ method: "GET", path: ui("bookings"), query: { state: "confirmed", q: "x", limit: 20 } })) as { items: unknown[]; nextCursor: string };
    const list = calls.find((c) => c.path === wirePath("bookings"))!;
    expect(list.query).toEqual({ state: "confirmed", limit: 20 });
    const names = op("get", "bookings").parameters!.map((p) => p.name);
    for (const k of Object.keys(list.query!)) expect(names).toContain(k);
    const b = S.bookingSchema.parse(page.items[0]);
    expect(b).toMatchObject({ customerName: "Asha", stationName: "Console 1", gameName: "Kart Racers", durationMinutes: 60, includedMinutes: 30, rewardMinutes: 15, shiftUid: ID2, currentStartAt: "2026-03-01T10:30:00.000Z" });
    expect(page.nextCursor).toBe("c2");
  });

  it("shows explicit unavailable names, a missing game and a missing total instead of inventing values", async () => {
    const { wire } = recorder((r) => {
      if (r.path.endsWith("/bookings")) return { items: [{ ...BOOKING, gameId: null, total: null }], nextCursor: null };
      throw new Error("lookup down");
    });
    const page = (await wire.request({ method: "GET", path: ui("bookings") })) as { items: unknown[] };
    expect(S.bookingSchema.parse(page.items[0])).toMatchObject({ customerName: "Customer name unavailable", stationName: "Station name unavailable", gameId: null, gameName: null, total: null });
  });

  it("maps the detail with session summary and shift history", async () => {
    const dto = { ...BOOKING, state: "live", session: { id: ID2, state: "live", version: 1, actualArrivalAt: T, actualStartAt: T, actualEndAt: null, earlyStartMinutes: null } };
    expect(check(respSchema("get", "bookings/{id}"), dto)).toBeNull();
    const { wire } = recorder(withLookups(() => dto));
    const d = S.bookingDetailSchema.parse(await wire.request({ method: "GET", path: ui(`bookings/${ID}`) }));
    expect(d.session).toMatchObject({ state: "live", stationName: "Console 1", customerName: "Asha", reservedMinutes: 60, endedAt: null });
    expect(d.shifts).toEqual([{ shiftUid: ID2, fromStartAt: T, toStartAt: "2026-03-01T10:30:00.000Z", reason: "Customer asked", at: T }]);
    // The contract carries no payment rows or allocations: they are unavailable (null), not empty lists.
    expect(d.payments).toBeNull();
    expect(d.allocations).toBeNull();
  });

  it("cancel reports every refund it created, not only the first", async () => {
    const out = { booking: { ...BOOKING, state: "cancelled" }, refund: { requiredMinor: "100", refundedMinor: "100", feeMinor: "0", state: "processing", refunds: [{ id: ID2, state: "requested" }, { id: ID, state: "succeeded" }] } };
    const { wire } = recorder(withLookups(() => out));
    const r = S.bookingActionResultSchema.parse(await wire.request({ method: "POST", path: ui(`bookings/${ID}/cancel`), body: { reason: "r", expectedVersion: 3 }, idempotencyKey: "k" }));
    expect(r.refund).toEqual({ status: "processing", refunds: [{ id: ID2, status: "requested" }, { id: ID, status: "succeeded" }] });
  });

  it("invents nothing: no actual start stays null, absent minute totals stay absent", async () => {
    const bare: Record<string, unknown> = { ...BOOKING };
    delete bare.includedMinutes;
    delete bare.rewardMinutes;
    const dto = { ...bare, state: "live", session: { id: ID2, state: "live", version: 1, actualArrivalAt: T, actualStartAt: null, actualEndAt: null, earlyStartMinutes: null } };
    const { wire } = recorder(withLookups(() => dto));
    const d = S.bookingDetailSchema.parse(await wire.request({ method: "GET", path: ui(`bookings/${ID}`) }));
    expect(d.session?.startedAt).toBeNull();
    expect(d.booking).not.toHaveProperty("includedMinutes");
    expect(d.booking).not.toHaveProperty("rewardMinutes");
  });

  it("create keeps the published request body and maps booking, hold and order", async () => {
    const body = { quoteId: ID, paymentMethod: "razorpay", expectedQuoteTotal: inr(30000) };
    expect(check(reqSchema("post", "bookings"), body)).toBeNull();
    const out = { booking: { ...BOOKING, state: "pending_payment" }, hold: { id: ID, state: "active", version: 1, expiresAt: T2 }, paymentOrder: { id: ID2, providerOrderId: "order_1", state: "created" } };
    expect(check(respSchema("post", "bookings"), out)).toBeNull();
    const { wire, calls } = recorder(withLookups(() => out));
    const r = S.bookingCreateResultSchema.parse(await wire.request({ method: "POST", path: ui("bookings"), body, idempotencyKey: "k" }));
    expect(r.hold).toEqual({ id: ID, expiresAt: T2 });
    expect(r.paymentOrder).toEqual({ id: ID2, providerOrderId: "order_1" });
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ body, idempotencyKey: "k" });
  });

  it("check-in, adjust arrival, shift, cancel and no-show map their responses", async () => {
    const checkIn = { booking: { ...BOOKING, state: "live" }, session: { id: ID, state: "live", version: 1, actualArrivalAt: T, actualStartAt: T, actualEndAt: null, earlyStartMinutes: null } };
    const shifted = { booking: BOOKING, shiftUid: ID2 };
    const cancelled = { booking: { ...BOOKING, state: "cancelled" }, refund: { requiredMinor: "100", refundedMinor: "100", feeMinor: "0", state: "processing", refunds: [{ id: ID2, state: "requested" }] }, rewards: {}, includedReleased: 0 };
    const noShow = { booking: { ...BOOKING, state: "no_show" }, forfeiture: { payment: "forfeited", reward: "forfeited" } };
    const cases: [string, unknown, (r: ReturnType<typeof S.bookingActionResultSchema.parse>) => void][] = [
      ["check-in", checkIn, (r) => expect(r.booking.state).toBe("live")],
      ["adjust-arrival", BOOKING, (r) => expect(r.booking.id).toBe(ID)],
      ["shift", shifted, (r) => expect(r.shiftUid).toBe(ID2)],
      ["cancel", cancelled, (r) => expect(r.refund).toEqual({ status: "processing", refunds: [{ id: ID2, status: "requested" }] })],
      ["no-show", noShow, (r) => expect(r.forfeiture).toEqual({ payment: "forfeited", reward: "forfeited" })],
    ];
    for (const [action, out, assert] of cases) {
      if (action === "shift" || action === "check-in") expect(check(respSchema("post", `bookings/{id}/${action}`), out)).toBeNull();
      const { wire, calls } = recorder(withLookups(() => out));
      const body = { reason: "r", expectedVersion: 3 };
      assert(S.bookingActionResultSchema.parse(await wire.request({ method: "POST", path: ui(`bookings/${ID}/${action}`), body, idempotencyKey: "k" })));
      expect(calls.find((c) => c.method === "POST")!.path).toBe(wirePath(`bookings/${ID}/${action}`));
    }
  });

  it("confirm-payment sends the UTR, drops an empty note and maps the payment summary", async () => {
    const out = { booking: { ...BOOKING, state: "confirmed", payment: { captured: inr(30000), refunded: inr(0), confirmed: true, status: "paid", utr: "UTR123456", note: null, claimedUtr: null, method: null } }, paymentId: ID2, replayed: false };
    expect(check(respSchema("post", "bookings/{id}/confirm-payment"), out)).toBeNull();
    const { wire, calls } = recorder(withLookups(() => out));
    const r = S.bookingActionResultSchema.parse(await wire.request({ method: "POST", path: ui(`bookings/${ID}/confirm-payment`), body: { utr: "UTR123456", note: "", expectedVersion: 3 }, idempotencyKey: "k" }));
    expect(r.booking.payment).toEqual({ confirmed: true, status: "paid", utr: "UTR123456", note: null, claimedUtr: null, method: null });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe(wirePath(`bookings/${ID}/confirm-payment`));
    expect(post.body).toEqual({ utr: "UTR123456", expectedVersion: 3 });
  });

  it("free-search maps only the free stations to UI stations and is not mistaken for a station id", async () => {
    const out = { startAt: T, endAt: T2, stations: [{ stationId: ID, label: "Console 1", maxPlayers: 4, typeId: ID2 }], reason: null };
    expect(check(respSchema("post", "stations/free-search"), out)).toBeNull();
    const { wire, calls } = recorder(withLookups(() => out));
    const body = { startAt: T, durationMinutes: 60 };
    const r = S.freeStationSearchResultSchema.parse(await wire.request({ method: "POST", path: ui("stations/free-search"), body }));
    expect(r.stations).toEqual([{ id: ID, name: "Console 1", capacity: 4, stationTypeId: ID2, extraStationTypeIds: [] }]);
    expect(check(reqSchema("post", "stations/free-search"), body)).toBeNull();
    expect(calls.find((c) => c.method === "POST")!.path).toBe(wirePath("stations/free-search"));
  });

  // Found against the real backend: the check-in dialog sends the empty note as reason "" (400, min length 1).
  it("leaves an empty optional check-in note out of the request", async () => {
    const out = { booking: { ...BOOKING, state: "live" }, session: { id: ID, state: "live", version: 1, actualArrivalAt: T, actualStartAt: T, actualEndAt: null, earlyStartMinutes: null } };
    const { wire, calls } = recorder(withLookups(() => out));
    await wire.request({ method: "POST", path: ui(`bookings/${ID}/check-in`), body: { actualArrivalAt: T, reason: "", expectedVersion: 3 }, idempotencyKey: "k" });
    const sent = calls.find((c) => c.method === "POST")!.body as Record<string, unknown>;
    expect(sent).toEqual({ actualArrivalAt: T, expectedVersion: 3 });
    expect(check(reqSchema("post", "bookings/{id}/check-in"), sent)).toBeNull();
    await wire.request({ method: "POST", path: ui(`bookings/${ID}/check-in`), body: { actualArrivalAt: T, reason: "Late bus", expectedVersion: 3 }, idempotencyKey: "k" });
    expect((calls.filter((c) => c.method === "POST")[1]!.body as Record<string, unknown>).reason).toBe("Late bus");
  });

  it("maps shift search slots and the cancel preview", async () => {
    const search = { originalDurationMinutes: 60, slots: [{ stationId: ID, startAt: T, endAt: T2, status: "full", availableMinutes: 60, reasons: [] }, { stationId: ID, startAt: T, endAt: T2, status: "unavailable", availableMinutes: 0, reasons: ["station_busy"] }] };
    expect(check(respSchema("post", "bookings/{id}/shift-search"), search)).toBeNull();
    const a = recorder(withLookups(() => search));
    const s = S.shiftSearchResultSchema.parse(await a.wire.request({ method: "POST", path: ui(`bookings/${ID}/shift-search`), body: { from: T, to: T2 } }));
    expect(s.alternatives).toEqual([{ startAt: T, endAt: T2, availability: "full", availableMinutes: 60 }]);
    const preview = { previewId: ID, fee: inr(0), refund: inr(30000), captured: inr(30000), expiresAt: T2, rewardImpact: { reservedRewardMinutes: 15, releasableMinutes: 15, expiredMinutes: 0, note: "n" }, includedImpact: { restoredOnCancel: [] } };
    expect(driftOf(respSchema("post", "bookings/{id}/cancel-preview"), preview)).toEqual([]);
    expect(check(respSchema("post", "bookings/{id}/cancel-preview"), preview)).toBeNull();
    const b = recorder(withLookups(() => preview));
    const p = S.cancelPreviewSchema.parse(await b.wire.request({ method: "POST", path: ui(`bookings/${ID}/cancel-preview`), body: { reason: "x" } }));
    expect(p).toMatchObject({ previewId: ID, refund: inr(30000), captured: inr(30000) });
    expect(p.rewardImpact).toMatch(/15 of 15 reward minutes/);
  });

  it("completing a session summarises the ledger outcome", async () => {
    const out = { session: { id: ID2, bookingId: ID, state: "completed", version: 2, actualArrivalAt: T, actualStartAt: T, actualEndAt: T2, earlyStartMinutes: null }, booking: { ...BOOKING, state: "completed", session: { id: ID2, state: "completed", version: 2, actualArrivalAt: T, actualStartAt: T, actualEndAt: T2, earlyStartMinutes: null } }, ledger: { consumedRewardMinutes: 15, consumedIncluded: true, creditedPaidMinutes: 45, earnedGrants: 0 } };
    const { wire } = recorder(withLookups(() => out));
    const r = S.sessionCompleteResultSchema.parse(await wire.request({ method: "POST", path: ui(`sessions/${ID2}/complete`), body: { actualEndAt: T2, expectedVersion: 1 }, idempotencyKey: "k" }));
    expect(r.session).toMatchObject({ state: "completed", actualMinutes: 60 });
    expect(r.ledgerOutcome).toMatch(/15 reward minutes consumed.*45 paid minutes credited/);
  });
});

describe("attention, live floor and calendar", () => {
  const CASE = { id: ID2, kind: "missed_checkin", state: "open", bookingId: ID, sessionId: null, reason: null, resolution: null, version: 1, createdAt: T, resolvedAt: null };

  it("maps cases with the linked booking and renames kinds", async () => {
    expect(check(respSchema("get", "attention"), { items: [CASE, { ...CASE, id: ID, kind: "outstanding_dues", bookingId: null }], nextCursor: null })).toBeNull();
    const { wire } = recorder(withLookups((r) => (r.path.endsWith("/attention") ? { items: [CASE, { ...CASE, id: ID, kind: "outstanding_dues", bookingId: null }], nextCursor: null } : { ...BOOKING, state: "released_attention" })));
    const page = (await wire.request({ method: "GET", path: ui("attention"), query: { state: "open" } })) as { items: unknown[] };
    expect(S.attentionCaseSchema.parse(page.items[0])).toMatchObject({ kind: "missed_check_in", customerName: "Asha", stationName: "Console 1", allocationReleased: true, shiftAllowanceRemaining: 0, summary: "Missed check-in" });
    expect(S.attentionCaseSchema.parse(page.items[1])).toMatchObject({ kind: "dues", customerName: "Not linked to a booking", bookingId: null, shiftAllowanceRemaining: 0 });
  });

  it("an autopay case targets a membership, not a booking: the reason is the summary (U-3, migration 0013)", async () => {
    // The backend stores attention_cases.membership_id, but AttentionCaseDto does not publish it; the reason names the membership.
    const autopay = { ...CASE, id: ID, kind: "other", bookingId: null, reason: "Autopay skipped: the renewal price is above the consented price" };
    expect(check(respSchema("get", "attention"), { items: [autopay], nextCursor: null })).toBeNull();
    expect(Object.keys((spec.components as { schemas: Record<string, { properties: object }> }).schemas.AttentionCaseDto.properties)).not.toContain("membershipId");
    const { wire, calls } = recorder(withLookups((r) => (r.path.endsWith("/attention") ? { items: [autopay], nextCursor: null } : BOOKING)));
    const page = (await wire.request({ method: "GET", path: ui("attention"), query: { state: "open" } })) as { items: unknown[] };
    expect(S.attentionCaseSchema.parse(page.items[0])).toMatchObject({ kind: "other", bookingId: null, customerName: "Not linked to a booking", summary: autopay.reason });
    expect(calls.some((c) => /\/bookings\//.test(c.path))).toBe(false);
  });

  it("resolve sends the published action names and the booking version", async () => {
    const wireBody = { action: "correct_checkin", reason: "Customer was here", expectedVersion: 1, actionPayload: { bookingVersion: 3 } };
    expect(check(reqSchema("post", "attention/{id}/resolve"), wireBody)).toBeNull();
    const out = { case: { ...CASE, state: "resolved", resolution: "correct_checkin", version: 2, resolvedAt: T2 }, entity: { booking: { ...BOOKING, state: "live" }, session: null } };
    const { wire, calls } = recorder(withLookups((r) => (r.method === "GET" && r.path.endsWith("/attention") ? { items: [CASE], nextCursor: null } : r.method === "GET" ? BOOKING : out)));
    const r = S.attentionResolveResultSchema.parse(await wire.request({ method: "POST", path: ui(`attention/${ID2}/resolve`), body: { action: "correct_check_in", reason: "Customer was here", expectedVersion: 1 }, idempotencyKey: "k" }));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual(wireBody);
    expect(r.case.state).toBe("resolved");
    expect(r.booking?.state).toBe("live");
  });

  it("no show maps to confirm_no_show", async () => {
    const { wire, calls } = recorder(withLookups((r) => (r.method === "GET" && r.path.endsWith("/attention") ? { items: [CASE], nextCursor: null } : r.method === "GET" ? BOOKING : { case: { ...CASE, state: "resolved", version: 2 }, entity: null })));
    await wire.request({ method: "POST", path: ui(`attention/${ID2}/resolve`), body: { action: "no_show", reason: "Gone", expectedVersion: 1 }, idempotencyKey: "k" });
    const sent = calls.find((c) => c.method === "POST")!.body as { action: string };
    expect(sent.action).toBe("confirm_no_show");
    expect(check(reqSchema("post", "attention/{id}/resolve"), sent)).toBeNull();
  });

  it("maps the live floor: status per station, current and next booking, attention", async () => {
    const alloc = (bookingId: string | null, extra = {}) => ({ allocationId: ID, bookingId, maintenanceId: null, state: "live", startAt: T, endAt: T2, ...extra });
    const floor = {
      at: T,
      showupGraceMinutes: 10,
      stations: [
        { stationId: ID, label: "Console 1", active: true, allocation: alloc(ID), next: alloc(ID2, { state: "confirmed" }), session: { id: ID2, bookingId: ID, actualStartAt: T } },
        { stationId: ID2, label: "PC 1", active: false, allocation: null, next: null, session: null },
      ],
      liveSessions: [{ id: ID2, bookingId: ID, actualStartAt: T }],
      attention: [{ ...CASE, bookingId: ID }],
    };
    expect(check(respSchema("get", "live-floor"), floor)).toBeNull();
    const { wire } = recorder(withLookups((r) => (r.path.endsWith("/live-floor") ? floor : { ...BOOKING, id: r.path.split("/").pop(), state: "live" })));
    const f = S.liveFloorSchema.parse(await wire.request({ method: "GET", path: ui("live-floor"), query: { at: T } }));
    expect(f.stations[0]).toMatchObject({ stationName: "Console 1", stationTypeName: "Console lounge", floorStatus: "live", attention: true, sessionEndsAt: T2, sessionStartedAt: T, serverNow: T });
    expect(f.stations[0].currentBooking?.id).toBe(ID);
    expect(f.stations[0].upcomingBooking?.id).toBe(ID2);
    expect(f.stations[1]).toMatchObject({ floorStatus: "offline", currentBooking: null });
  });

  it("requests only the event types the contract serves", async () => {
    const dto = { events: [{ id: `booking:${ID}`, type: "booking", start: T, end: T2, resourceId: ID, status: "confirmed", entityId: ID }, { id: `maintenance:${ID}`, type: "maintenance", start: T, end: T2, resourceId: null, status: "scheduled", entityId: ID }] };
    // Round 3: the schema declares the `<type>:<uuid>` ids and a nullable resource.
    expect(driftOf(respSchema("get", "calendar"), dto)).toEqual([]);
    const { wire, calls } = recorder(withLookups(() => dto));
    const r = S.calendarSchema.parse(await wire.request({ method: "GET", path: ui("calendar"), query: { from: T, to: T2, types: "booking,session,hold,maintenance" } }));
    expect(calls.find((c) => c.path.endsWith("/calendar"))!.query).toEqual({ from: T, to: T2, types: "booking,maintenance", stationIds: undefined });
    expect(r.events[0].title).toBe("Booking on Console 1 (confirmed)");
    const none = recorder(withLookups(() => dto));
    expect(await none.wire.request({ method: "GET", path: ui("calendar"), query: { from: T, to: T2, types: "session,hold" } })).toEqual({ events: [] });
    expect(none.calls.some((c) => c.path.endsWith("/calendar"))).toBe(false);
  });

  it("availability and quotes", async () => {
    const slots = { slots: [{ stationId: ID, startAt: T, endAt: T2, status: "partial", availableMinutes: 30, reasons: ["station_busy"] }] };
    expect(check(respSchema("post", "availability/search"), slots)).toBeNull();
    const a = recorder(withLookups(() => slots));
    expect(S.availabilitySearchResultSchema.parse(await a.wire.request({ method: "POST", path: ui("availability/search"), body: { players: 2, from: T, to: T2, durationMinutes: 60 } })).slots[0]).toMatchObject({ availability: "partial", availableMinutes: 30 });
    const quote = {
      quoteId: ID, expiresAt: T2, total: inr(25000), policyVersions: { pricing: ID, cancellation: 2 },
      lines: [{ kind: "station", description: "Console 1, 60 min", amount: inr(30000), discount: inr(5000), paidMinutes: 60, rewardMinutes: 0 }],
      eligibleBenefits: [{ mode: "membership", planVersionIds: [], membershipDiscount: inr(5000), reward: { minutes: 15, plan: null }, included: { minutes: 30, allocations: [], availability: [] }, trace: [] }],
    };
    expect(check(respSchema("post", "quotes"), quote)).toBeNull();
    const input = { customerId: ID, stationId: ID, players: 2, gameId: ID, startAt: T, durationMinutes: 60, rewardSelection: "15" };
    const b = recorder(withLookups(() => quote));
    const q = S.quoteSchema.parse(await b.wire.request({ method: "POST", path: ui("quotes"), body: input }));
    const sent = b.calls.find((c) => c.path.endsWith("/quotes"))!.body;
    expect(check(reqSchema("post", "quotes"), sent)).toBeNull();
    expect((sent as { rewardSelection: unknown }).rewardSelection).toEqual({ minutes: 15 });
    expect(q.lines[0]).toEqual({ label: "Console 1, 60 min", amount: inr(30000), discount: inr(5000), paidMinutes: 60, rewardMinutes: 0 });
    expect(q.eligibleBenefits.join(" ")).toMatch(/15 reward minutes.*30 included membership minutes/);
    expect(q.policyVersions).toEqual({ pricing: ID, cancellation: "2" });
    // Walk-in (starts now, no grid or lead time rule) is sent unchanged on both the quote and the booking.
    const w = recorder(withLookups(() => quote));
    await w.wire.request({ method: "POST", path: ui("quotes"), body: { ...input, rewardSelection: undefined, walkIn: true } });
    const walkSent = w.calls.find((c) => c.path.endsWith("/quotes"))!.body;
    expect(walkSent).toMatchObject({ walkIn: true });
    expect(check(reqSchema("post", "quotes"), walkSent)).toBeNull();
    expect(check(reqSchema("post", "bookings"), { quoteId: ID, paymentMethod: "cash", expectedQuoteTotal: inr(25000), walkIn: true })).toBeNull();
    expect(check(reqSchema("post", "bookings"), { quoteId: ID, paymentMethod: "cash", expectedQuoteTotal: inr(25000), amountPaidMinor: "10000" })).toBeNull();
  });
});

describe("payments, refunds, expenses, closing, reports, exports (fixtures from the backend services)", () => {
  const PAYMENT = { id: ID, orderId: null, bookingId: ID, membershipId: null, amount: inr(30000), method: "cash", state: "captured", providerPaymentId: null, capturedAt: T, version: 2, createdAt: T };
  const REFUND = { id: ID2, paymentId: ID, amount: inr(10000), state: "processed", reason: "Goodwill", providerRefundId: null, feeSnapshot: null, version: 1, createdAt: T };

  it("derives refunded amounts and partial/full refund status from the refunds list", async () => {
    const { wire, calls } = recorder(withLookups((r) => (r.path.endsWith("/refunds") ? { items: [REFUND, { ...REFUND, id: ID, state: "failed" }], nextCursor: null } : { items: [PAYMENT, { ...PAYMENT, id: ID2, state: "pending" }], nextCursor: null })));
    const page = (await wire.request({ method: "GET", path: ui("payments"), query: { status: "partial_refund", limit: 25 } })) as { items: unknown[] };
    expect(calls.find((c) => c.path.endsWith("/payments"))!.query).toEqual({ limit: 25 });
    expect(page.items).toHaveLength(1);
    expect(S.paymentSchema.parse(page.items[0])).toMatchObject({ status: "partial_refund", refunded: inr(10000), method: "cash" });
    const full = recorder((r) => (r.path.endsWith("/refunds") ? { items: [{ ...REFUND, amount: inr(30000) }], nextCursor: null } : { items: [PAYMENT], nextCursor: null }));
    const p = (await full.wire.request({ method: "GET", path: ui("payments") })) as { items: { status: string }[] };
    expect(p.items[0].status).toBe("refunded");
  });

  it("refund requests keep the published body and map the refund", async () => {
    const body = { amountMinor: "10000", reason: "Goodwill", expectedVersion: 2 };
    expect(check(reqSchema("post", "payments/{id}/refunds"), body)).toBeNull();
    const { wire } = recorder(() => ({ ...REFUND, paymentVersion: 3 }));
    expect(S.refundSchema.parse(await wire.request({ method: "POST", path: ui(`payments/${ID}/refunds`), body, idempotencyKey: "k" }))).toMatchObject({ status: "processed", amount: inr(10000), paymentId: ID });
    const list = recorder(() => ({ items: [REFUND], nextCursor: null }));
    const r = (await list.wire.request({ method: "GET", path: ui("refunds") })) as { items: unknown[] };
    expect(S.refundSchema.parse(r.items[0]).status).toBe("processed");
  });

  it("maps payment orders and verification", async () => {
    const order = { id: ID, bookingId: ID, membershipId: null, amount: inr(30000), method: "razorpay", state: "created", provider: "razorpay", providerOrderId: "order_1", keyId: "k", version: 1, createdAt: T };
    const a = recorder(() => order);
    const o = S.paymentOrderSchema.parse(await a.wire.request({ method: "POST", path: ui("payments/orders"), body: { bookingId: ID }, idempotencyKey: "k" }));
    expect(o).toMatchObject({ providerOrderId: "order_1", payment: { status: "created", amount: inr(30000) } });
    const b = recorder((r) => (r.path.endsWith("/refunds") ? { items: [], nextCursor: null } : { payment: PAYMENT, order, applied: true }));
    expect(S.paymentSchema.parse(await b.wire.request({ method: "POST", path: ui(`payments/${ID}/verify`), body: { providerOrderId: "o", providerPaymentId: "p", signature: "s" }, idempotencyKey: "k" }))).toMatchObject({ status: "captured" });
  });

  it("expenses: UI input becomes the published body, the DTO becomes a UI expense", async () => {
    const dto = { id: ID, version: 1, category: "utilities", businessDate: "2026-03-01", amount: inr(125000), method: "upi", receiptRef: "INV-9", reversalOfId: null, createdAt: T, updatedAt: T };
    expect(driftOf(respSchema("get", "expenses/{id}"), dto)).toEqual([]);
    expect(check(respSchema("get", "expenses/{id}"), dto)).toBeNull();
    const { wire, calls } = recorder((r) => (r.path.endsWith("/venues") ? VENUES : r.method === "GET" ? { items: [dto], nextCursor: null } : dto));
    const created = await wire.request({ method: "POST", path: ui("expenses"), body: { category: "utilities", amountMinor: "125000", incurredOn: "2026-03-01", method: "upi", note: "INV-9" }, idempotencyKey: "k" });
    const sent = calls.find((c) => c.method === "POST")!.body;
    expect(check(reqSchema("post", "expenses"), sent)).toBeNull();
    expect(S.expenseSchema.parse(created)).toMatchObject({ category: "utilities", incurredOn: "2026-03-01", note: "INV-9", method: "upi", reversible: false, status: "active" });
    const patch = recorder((r) => (r.path.endsWith("/venues") ? VENUES : dto));
    await patch.wire.request({ method: "PATCH", path: ui(`expenses/${ID}`), body: { category: "rent", expectedVersion: 1 }, idempotencyKey: "k" });
    expect(check(reqSchema("patch", "expenses/{id}"), patch.calls.find((c) => c.method === "PATCH")!.body)).toBeNull();
    const list = (await wire.request({ method: "GET", path: ui("expenses"), query: { status: "archived" } })) as { items: unknown[] };
    expect(list.items).toEqual([]);
  });

  it("the refund route is the override: the body carries only the published fields (U-11)", async () => {
    const refund = recorder(() => ({ id: ID, paymentId: ID, state: "requested", amount: { amountMinor: "100", currency: "INR" }, reason: "r", createdAt: T }));
    await refund.wire.request({ method: "POST", path: ui(`payments/${ID}/refunds`), body: { amountMinor: "100", reason: "r", expectedVersion: 1 }, idempotencyKey: "k" }).catch(() => undefined);
    const rc = refund.calls.find((c) => c.method === "POST")!;
    expect(rc.body).toEqual({ amountMinor: "100", reason: "r", expectedVersion: 1 });
    expect(check(reqSchema("post", "payments/{id}/refunds"), rc.body)).toBeNull();
  });

  it("there is no expense reversal endpoint, so archive is refused without calling the backend", async () => {
    const { wire, calls } = recorder(() => ({}));
    await expect(wire.request({ method: "POST", path: ui(`expenses/${ID}/archive`), body: { expectedVersion: 1 }, idempotencyKey: "k" })).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
    expect(calls).toHaveLength(0);
    expect(Object.keys(spec.paths).some((p) => /expenses\/\{id\}\/(archive|reverse)/.test(p))).toBe(false);
  });

  it("daily closing: preview and close map revisions and signed differences", async () => {
    const preview = {
      businessDate: "2026-03-01", timezone: "Asia/Kolkata", expectedCash: inr(5000), expectedCashSignedMinor: "5000",
      components: { cashCaptured: inr(8000), cashRefunded: inr(1000), cashExpenses: inr(2000), onlineCaptured: inr(9000) }, unresolved: { liveSessions: 1, openAttentionCases: 2 }, latestRevision: 0, nextRevision: 1,
    };
    const a = recorder(() => preview);
    const p = S.dailyClosingPreviewSchema.parse(await a.wire.request({ method: "GET", path: ui("daily-closing/2026-03-01/preview") }));
    expect(p).toMatchObject({ date: "2026-03-01", expectedCash: inr(5000), onlineCaptured: inr(9000), unresolvedCases: 2, liveSessions: 1, closed: false, version: 1 });
    const closed = S.dailyClosingPreviewSchema.parse(await recorder(() => ({ ...preview, latestRevision: 1, nextRevision: 2 })).wire.request({ method: "GET", path: ui("daily-closing/2026-03-01/preview") }));
    expect(closed).toMatchObject({ closed: true, version: 2 });
    const body = { actualCash: inr(4000), reason: "Short", expectedVersion: 1 };
    expect(check(reqSchema("post", "daily-closing/{date}"), body)).toBeNull();
    const out = { id: ID, businessDate: "2026-03-01", revision: 1, expectedCash: inr(5000), expectedCashSignedMinor: "5000", actualCash: inr(4000), differenceSignedMinor: "-1000", snapshot: {}, reason: "Short", closedAt: T };
    const b = recorder(() => out);
    expect(S.dailyClosingResultSchema.parse(await b.wire.request({ method: "POST", path: ui("daily-closing/2026-03-01"), body, idempotencyKey: "k" }))).toMatchObject({ difference: inr(-1000), actualCash: inr(4000), version: 1 });
  });

  it("reports: revenue is the contract's sales report, money stays exact", async () => {
    const sales = {
      type: "sales", from: "2026-03-01", to: "2026-03-02", timezone: "Asia/Kolkata", currency: "INR", generatedFrom: "live data",
      items: [{ date: "2026-03-01", payments: 3, cash: inr(1000), upi: inr(2000), razorpay: inr(0), collected: inr(3000), refunds: inr(100), expenses: inr(200), netMinor: "2700" }],
      totals: { collected: inr(3000), refunds: inr(100), expenses: inr(200), netMinor: "2700" },
    };
    const { wire, calls } = recorder(() => sales);
    const r = S.reportSchema.parse(await wire.request({ method: "GET", path: ui("reports"), query: { type: "revenue", from: "2026-03-01", to: "2026-03-02" } }));
    expect(calls[0].query).toEqual({ type: "sales", from: "2026-03-01", to: "2026-03-02" });
    expect(r.type).toBe("revenue");
    expect(r.summary.totalRevenue).toEqual(inr(3000));
    expect(r.summary.netMinor).toEqual(inr(2700));
    expect(r.series[0]).toMatchObject({ date: "2026-03-01", collectedMinor: 3000, cashMinor: 1000, netMinor: 2700, payments: 3 });
  });

  it("reports: bookings, occupancy, loyalty and cash map to series, unknown types are refused", async () => {
    const head = { from: "2026-03-01", to: "2026-03-01", timezone: "Asia/Kolkata", currency: "INR", generatedFrom: "live data" };
    const cases: [string, unknown, string][] = [
      ["bookings", { ...head, type: "bookings", items: [{ date: "2026-03-01", states: { confirmed: 2, cancelled: 1 }, total: 3 }], totals: { states: { confirmed: 2, cancelled: 1 }, total: 3 } }, "states_confirmed"],
      ["occupancy", { ...head, type: "occupancy", items: [{ stationId: ID, station: "Console 1", bookings: 2, bookedMinutes: 120 }], totals: { bookings: 2, bookedMinutes: 120 }, note: "n" }, "bookedMinutes"],
      ["loyalty", { ...head, type: "loyalty", items: [{ date: "2026-03-01", minutesByKind: { earn: 60 } }], totals: { minutesByKind: { earn: 60 } } }, "minutesByKind_earn"],
      ["cash", { ...head, type: "cash", items: [{ date: "2026-03-01", cashCaptured: inr(100), cashRefunded: inr(0), cashExpenses: inr(0), onlineCaptured: inr(5), expectedCashSignedMinor: "100", latestClosingRevision: 0 }], totals: { expectedCashSignedMinor: "100" } }, "cashCapturedMinor"],
    ];
    for (const [type, dto, key] of cases) {
      const { wire, calls } = recorder(() => dto);
      const r = S.reportSchema.parse(await wire.request({ method: "GET", path: ui("reports"), query: { type, from: "2026-03-01", to: "2026-03-01" } }));
      expect(calls[0].query!.type).toBe(type);
      expect(Object.keys(r.series[0])).toContain(key);
    }
    const bad = recorder(() => ({}));
    await expect(bad.wire.request({ method: "GET", path: ui("reports"), query: { type: "peak_hours", from: "2026-03-01", to: "2026-03-01" } })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(bad.calls).toHaveLength(0);
    const types = ((op("get", "reports") as unknown as { parameters: { name: string; schema: { enum?: string[] } }[] }).parameters.find((p) => p.name === "type")!.schema.enum)!;
    expect(types.sort()).toEqual(["bookings", "cash", "loyalty", "occupancy", "sales"]);
  });

  it("exports: UI report types map to export types, status polls and the file arrives as base64", async () => {
    const job = { id: ID, type: "payments", format: "csv", status: "succeeded", filters: { from: "2026-03-01", to: "2026-03-02" }, rowCount: 4, checksumSha256: "ab", expiresAt: T2, createdAt: T, updatedAt: T };
    const body = { type: "revenue", format: "csv", filters: { from: "2026-03-01", to: "2026-03-02" } };
    const { wire, calls } = recorder(() => job);
    const j = S.exportJobSchema.parse(await wire.request({ method: "POST", path: ui("exports"), body, idempotencyKey: "k" }));
    const sent = calls[0].body as { type: string };
    expect(sent.type).toBe("payments");
    expect(check(reqSchema("post", "exports"), sent)).toBeNull();
    expect(j).toMatchObject({ status: "succeeded", rowCount: 4, type: "payments" });
    const file = { id: ID, filename: "payments-11111111.csv", contentType: "text/csv; charset=utf-8", sizeBytes: 5, checksumSha256: "ab", expiresAt: T2, contentBase64: btoa("a,b\n1,2") };
    const d = recorder(() => file);
    const dl = S.exportDownloadSchema.parse(await d.wire.request({ method: "GET", path: ui(`exports/${ID}/download`) }));
    expect(atob(dl.contentBase64)).toBe("a,b\n1,2");
    expect(d.calls[0].path).toBe(wirePath(`exports/${ID}/download`));
  });

  it("customer rewards and ledger", async () => {
    const rewards = { grants: [{ id: ID, loyaltyVersionId: null, earnedMinutes: 60, availableMinutes: 45, reservedMinutes: 15, expiresAt: T2, expired: false, createdAt: T }], balances: { availableMinutes: 45, reservedMinutes: 15 } };
    expect(S.rewardBalanceSchema.parse(await recorder(() => rewards).wire.request({ method: "GET", path: ui(`customers/${ID}/rewards`) }))).toEqual({ availableMinutes: 45, reservedMinutes: 15 });
    const ledger = { items: [{ id: ID, kind: "consume", minutesDelta: -15, grantId: ID, bookingId: ID, reason: null, idempotencyKey: "k", createdAt: T }, { id: ID2, kind: "adjust", minutesDelta: 5, grantId: ID, bookingId: null, reason: "Goodwill", idempotencyKey: "k2", createdAt: T }], nextCursor: null };
    const page = (await recorder(() => ledger).wire.request({ method: "GET", path: ui(`customers/${ID}/ledger`) })) as { items: unknown[] };
    expect(page.items.map((i) => S.ledgerEntrySchema.parse(i))).toMatchObject([{ kind: "consumed", minutes: -15 }, { kind: "adjusted", minutes: 5, note: "Goodwill" }]);
  });

  it("job and backup status", async () => {
    const jobs = { generatedAt: T, queue: { queued: 0, running: 0, retry: 1, dead: 0, oldestDueLagSeconds: 0 }, kinds: [{ kind: "export_generate", lastSuccessAt: T, failing: 1, dead: 0 }, { kind: "hold_expiry", lastSuccessAt: null, failing: 0, dead: 2 }] };
    const j = S.jobsStatusSchema.parse(await recorder(() => jobs).wire.request({ method: "GET", path: ui("jobs/status") }));
    expect(j.jobs).toEqual([{ name: "export_generate", state: "retry", lastRunAt: T }, { name: "hold_expiry", state: "dead", lastRunAt: null }]);
    const backups = { lastSuccessAt: T, lastSuccessAgeHours: 3, stale: false, staleAfterHours: 26, scheduled: true, storage: "local", failedSinceLastSuccess: 0, recent: [] };
    expect(S.backupsStatusSchema.parse(await recorder(() => backups).wire.request({ method: "GET", path: ui("backups/status") }))).toEqual({ lastBackupAt: T, state: "ok" });
    expect(S.backupsStatusSchema.parse(await recorder(() => ({ ...backups, stale: true })).wire.request({ method: "GET", path: ui("backups/status") })).state).toBe("stale");
  });
});

// ---- membership plans and loyalty programs --------------------------------------------------
/** Mirror of validateRule in bmz-backend backend/src/modules/benefits/rule-engine.ts (effect shape per kind). */
function ruleProblems(r: Record<string, unknown>): string[] {
  const out: string[] = [];
  const e = (r.effect ?? {}) as Record<string, unknown>;
  const only = (keys: string[]) => Object.keys(e).filter((k) => !keys.includes(k)).forEach((k) => out.push(`unknown key ${k}`));
  const digits = (v: unknown) => typeof v === "string" && /^\d{1,15}$/.test(v);
  const pos = (v: unknown) => Number.isInteger(v) && (v as number) > 0;
  for (const k of Object.keys(r)) if (!["name", "ruleKind", "priority", "predicate", "effect", "enabled"].includes(k)) out.push(`unknown rule key ${k}`);
  if (r.name !== undefined && (typeof r.name !== "string" || r.name.trim().length < 1 || r.name.length > 120)) out.push("name");
  switch (r.ruleKind) {
    case "discount":
      if (e.type === "percent") { only(["type", "basisPoints"]); if (!Number.isInteger(e.basisPoints) || (e.basisPoints as number) < 1 || (e.basisPoints as number) > 10000) out.push("basisPoints"); }
      else if (e.type === "fixed") { only(["type", "amountMinor"]); if (!digits(e.amountMinor)) out.push("amountMinor"); }
      else out.push("discount type");
      break;
    case "special_tariff": only(["amountMinor"]); if (!digits(e.amountMinor)) out.push("amountMinor"); break;
    case "earn": only(["thresholdMinutes", "rewardMinutes", "periodDays", "expiryDays", "repeatable"]); for (const k of ["thresholdMinutes", "rewardMinutes", "periodDays", "expiryDays"]) if (!pos(e[k])) out.push(k); break;
    case "included": only(["minutes", "sessions", "windowDays"]); if ((e.minutes === undefined) === (e.sessions === undefined)) out.push("minutes or sessions"); break;
    case "access": if (e.type !== "grant" && e.type !== "deny") out.push("access type"); break;
    default: out.push("ruleKind");
  }
  return out;
}
const NO_PRED = { stationTypeIds: [], stationIds: [], gameIds: [], accessoryIds: [], excludeStationIds: [], excludeGameIds: [], excludeAccessoryIds: [], players: null };
const ANY_TIME = { days: [], startTime: null, endTime: null };
const uiRule = (name: string, effect: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ name, predicate: { ...NO_PRED, ...(extra.predicate as object) }, schedule: { ...ANY_TIME, ...(extra.schedule as object) }, effect, repeatable: false });

describe("membership plans and loyalty programs", () => {
  const WIRE_RULES = [
    { id: ID, ruleKind: "included", priority: 100, predicate: { all: [{ in: { field: "stationTypeId", values: [ID2] } }] }, effect: { minutes: 600 }, enabled: true, name: null },
    { id: ID2, ruleKind: "discount", priority: 100, predicate: { all: [{ window: { weekdays: [1, 2], from: "10:00", to: "17:00" } }, { eq: { field: "players", value: 2 } }] }, effect: { type: "percent", basisPoints: 1000 }, enabled: true },
    { id: "33333333-2222-4333-8444-555555555555", ruleKind: "access", priority: 5, predicate: { all: [] }, effect: { type: "grant", exclusive: true }, enabled: true },
    { id: "44444444-2222-4333-8444-555555555555", ruleKind: "discount", priority: 100, predicate: { any: [] }, effect: { type: "fixed", amountMinor: "100" }, enabled: true },
  ];
  const PLAN = { id: ID, version: 2, name: "Gold", isDefault: false, active: true, planVersionId: ID2, versionNo: 3, priceMinor: "99900", validityDays: 30, stackable: false, priority: 10, effectiveAt: T, renewable: true, rules: WIRE_RULES, archivedAt: null, createdAt: T, updatedAt: T };

  it("the published plan response and request schemas accept the fixtures", () => {
    expect(driftOf(respSchema("get", "membership-plans/{id}"), PLAN)).toEqual([]);
    expect(check(respSchema("get", "membership-plans/{id}"), PLAN)).toBeNull();
  });

  const planServer: Responder = (r) => (r.path.endsWith("/venues") ? VENUES : r.path.endsWith("/membership-plans") ? { items: [PLAN], nextCursor: null } : PLAN);

  it("maps a plan: scalar fields, editable rules, included minutes, exclusive access and kept rules", async () => {
    const { wire } = recorder((r) => (r.query?.status === "archived" ? { items: [], nextCursor: null } : planServer(r)));
    const p = S.membershipPlanSchema.parse(await wire.request({ method: "GET", path: ui(`membership-plans/${ID}`) }));
    expect(p).toMatchObject({ name: "Gold", price: inr(99900), validityDays: 30, includedMinutes: 600, exclusiveAccess: true, stackable: false, priority: 10, ruleCount: 4, status: "active", renewable: true });
    expect(p.rules).toHaveLength(2);
    expect(p.rules[0]).toMatchObject({ id: ID, effect: { type: "included_minutes", minutes: 600 }, predicate: { stationTypeIds: [ID2] } });
    expect(p.rules[1]).toMatchObject({ effect: { type: "percentage_discount", percent: 10 }, schedule: { days: [1, 2], startTime: "10:00", endTime: "17:00" }, predicate: { players: 2 } });
    expect(p.extraRules).toHaveLength(2);
    const list = (await wire.request({ method: "GET", path: ui("membership-plans") })) as { items: { status: string }[] };
    expect(list.items[0].status).toBe("active");
  });

  it("an update sends rules the backend validates and keeps the rules the UI cannot edit", async () => {
    const { wire, calls } = recorder(planServer);
    const current = S.membershipPlanSchema.parse(await wire.request({ method: "GET", path: ui(`membership-plans/${ID}`) }));
    await wire.request({
      method: "PATCH", path: ui(`membership-plans/${ID}`), idempotencyKey: "k",
      body: { name: "Gold", priceMinor: "99900", validityDays: 30, includedMinutes: 600, exclusiveAccess: true, stackable: false, priority: 10, renewable: false, rules: current.rules, extraRules: current.extraRules, expectedVersion: 2 },
    });
    const sent = calls.find((c) => c.method === "PATCH")!.body as { rules: Record<string, unknown>[] };
    expect(check(reqSchema("patch", "membership-plans/{id}"), sent)).toBeNull();
    expect(sent.rules.flatMap(ruleProblems)).toEqual([]);
    expect(sent.rules.map((r) => r.ruleKind)).toEqual(["included", "discount", "access", "discount"]);
    expect(sent.rules.filter((r) => r.ruleKind === "access")).toHaveLength(1);
    expect(Object.keys(sent).sort()).toEqual(["expectedVersion", "name", "priceMinor", "priority", "renewable", "rules", "stackable", "validityDays"]);
    expect((sent as unknown as { renewable: boolean }).renewable).toBe(false);
  });

  it("rule names round trip (ADR-016): a stored name is shown and sent, an unnamed rule gets a placeholder", async () => {
    const named = { ...PLAN, rules: [{ ...WIRE_RULES[0], name: "Weekday minutes" }, WIRE_RULES[1]] };
    const { wire, calls } = recorder((r) => (r.path.endsWith("/venues") ? VENUES : r.query?.status === "archived" ? { items: [], nextCursor: null } : named));
    const p = S.membershipPlanSchema.parse(await wire.request({ method: "GET", path: ui(`membership-plans/${ID}`) }));
    expect(p.rules.map((r) => r.name)).toEqual(["Weekday minutes", "Rule 2"]);
    await wire.request({ method: "PATCH", path: ui(`membership-plans/${ID}`), idempotencyKey: "k", body: { name: "Gold", rules: p.rules, extraRules: [], expectedVersion: 2 } });
    const sent = calls.find((c) => c.method === "PATCH")!.body as { rules: { name?: string }[] };
    expect(check(reqSchema("patch", "membership-plans/{id}"), sent)).toBeNull();
    expect(sent.rules[0].name).toBe("Weekday minutes");
  });

  it("turning exclusive access on adds the grant rule, turning it off removes it, plan level minutes become a rule", async () => {
    const { wire, calls } = recorder(planServer);
    const base = { name: "Silver", priceMinor: "0", validityDays: 30, stackable: false, priority: 1, renewable: false, rules: [], extraRules: [] };
    await wire.request({ method: "POST", path: ui("membership-plans"), idempotencyKey: "k", body: { ...base, exclusiveAccess: true, includedMinutes: 120 } });
    const created = calls.find((c) => c.method === "POST")!.body as { rules: Record<string, unknown>[] };
    expect(check(reqSchema("post", "membership-plans"), created)).toBeNull();
    expect(created.rules).toEqual([
      { ruleKind: "included", predicate: { all: [] }, effect: { minutes: 120 } },
      { ruleKind: "access", predicate: { all: [] }, effect: { type: "grant", exclusive: true } },
    ]);
    const off = recorder(planServer);
    await off.wire.request({ method: "PATCH", path: ui(`membership-plans/${ID}`), idempotencyKey: "k", body: { ...base, exclusiveAccess: false, includedMinutes: 0, extraRules: [WIRE_RULES[2], WIRE_RULES[3]], expectedVersion: 2 } });
    const sent = off.calls.find((c) => c.method === "PATCH")!.body as { rules: { ruleKind: string }[] };
    expect(sent.rules.map((r) => r.ruleKind)).toEqual(["discount"]);
  });

  it("an earn rule without accumulation or expiry is refused with a field error before anything is sent", async () => {
    const { wire, calls } = recorder(planServer);
    const rule = uiRule("Earn", { type: "earn_reward", paidMinutes: 600, rewardMinutes: 60, accumulationDays: null, expiryDays: 60 });
    const err = await wire.request({ method: "POST", path: ui("membership-plans"), idempotencyKey: "k", body: { name: "x", rules: [rule] } }).catch((e) => e);
    expect(err).toMatchObject({ code: "INVALID_INPUT", fieldErrors: { "rules.0.accumulationDays": [expect.stringContaining("accumulation")] } });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("every UI effect becomes a rule the backend rule validator accepts, and reads back to the same effect", () => {
    const effects: Record<string, unknown>[] = [
      { type: "included_minutes", minutes: 60 },
      { type: "fixed_discount", amountMinor: "5000" },
      { type: "percentage_discount", percent: 15 },
      { type: "special_tariff", hourlyRateMinor: "9000" },
      { type: "earn_reward", paidMinutes: 600, rewardMinutes: 60, accumulationDays: 90, expiryDays: 60 },
    ];
    for (const effect of effects) {
      const rule = { ...uiRule("r", effect, { predicate: { stationTypeIds: [ID2], excludeGameIds: [ID], players: 1 }, schedule: { days: [0, 6], startTime: "09:00", endTime: "12:00" } }), repeatable: effect.type === "earn_reward" };
      const w = ruleToWire(rule) as Record<string, unknown>;
      expect(ruleProblems(w), JSON.stringify(w)).toEqual([]);
      const back = ruleToUi({ ...w, id: ID, enabled: true }, 0)!;
      expect(back.effect).toEqual(effect);
      expect(back.predicate).toEqual(rule.predicate);
      expect(back.schedule).toEqual(rule.schedule);
    }
  });

  it("predicates round trip and unknown shapes are not edited", () => {
    const pred = { ...NO_PRED, gameIds: [ID], excludeAccessoryIds: [ID2] };
    expect(predicateToUi(predicateToWire(pred, ANY_TIME))).toEqual({ predicate: pred, schedule: ANY_TIME });
    expect(predicateToUi({ any: [] })).toBeNull();
    expect(predicateToUi({ all: [{ range: { field: "players", min: 2 } }] })).toBeNull();
    expect(ruleToUi({ id: ID, ruleKind: "discount", predicate: { all: [] }, effect: { type: "percent", basisPoints: 1050 }, enabled: true }, 0)).toBeNull();
    expect(ruleToUi({ id: ID, ruleKind: "included", predicate: { all: [] }, effect: { sessions: 3 }, enabled: true }, 0)).toBeNull();
  });

  it("plan archive and restore send the version only; preview maps the evaluation", async () => {
    const { wire, calls } = recorder(planServer);
    await wire.request({ method: "POST", path: ui(`membership-plans/${ID}/archive`), body: { expectedVersion: 2 }, idempotencyKey: "k" });
    expect(check(reqSchema("post", "membership-plans/{id}/archive"), calls.find((c) => c.method === "POST")!.body)).toBeNull();
    const preview = {
      planId: ID, planVersionId: ID2, versionNo: 3, assumes: "the membership covers the whole interval", access: { allowed: true, reason: "ok", trace: [] },
      appliedRules: [{ ruleId: ID, outcome: "applied", reason: "10% off", kind: "discount", planVersionId: ID2 }], rejectedRules: [{ ruleId: ID2, outcome: "rejected", reason: "outside schedule", kind: "discount", planVersionId: ID2 }],
      trace: [], lines: [], total: inr(27000), originalTotal: inr(30000), progress: [], included: { coveredMinutes: 30, allocations: [], availability: [], note: "n" }, expiry: null,
    };
    const p = recorder((r) => (r.path.endsWith("/venues") ? VENUES : preview));
    const r = S.planPreviewSchema.parse(await p.wire.request({ method: "POST", path: ui(`membership-plans/${ID}/preview`), body: { bookingContext: { stationId: ID, players: 2, startAt: T, durationMinutes: 60 } } }));
    expect(r).toMatchObject({ eligible: true, appliedRuleIds: [ID], rejectedRules: [{ ruleId: ID2, reason: "outside schedule" }] });
    expect(r.explanation).toMatch(/instead of/);
    // Found against the real backend: the context was dropped, so the server answered 400 for the missing stationId.
    const sent = p.calls.find((c) => c.path.endsWith("/preview"))!;
    expect(sent.body).toEqual({ bookingContext: { stationId: ID, players: 2, startAt: T, durationMinutes: 60 } });
    expect(check(reqSchema("post", "membership-plans/{id}/preview"), sent.body)).toBeNull();
    // The UI station type is a filter only: the backend context is a strict object and must not receive it.
    const withType = recorder((q) => (q.path.endsWith("/venues") ? VENUES : preview));
    await withType.wire.request({ method: "POST", path: ui(`membership-plans/${ID}/preview`), body: { bookingContext: { stationTypeId: ID2, stationId: ID, players: 1, startAt: T, durationMinutes: 30 } } });
    expect(withType.calls.find((c) => c.path.endsWith("/preview"))!.body).toEqual({ bookingContext: { stationId: ID, players: 1, startAt: T, durationMinutes: 30 } });
    await expect(recorder((q) => (q.path.endsWith("/venues") ? VENUES : preview)).wire.request({ method: "POST", path: ui(`membership-plans/${ID}/preview`), body: { bookingContext: {} } })).rejects.toMatchObject({ code: "INVALID_INPUT", fieldErrors: { stationId: ["Choose a station"] } });
    const denied = S.planPreviewSchema.parse(await recorder((q) => (q.path.endsWith("/venues") ? VENUES : { ...preview, access: { allowed: false, reason: "membership_required", trace: [] } })).wire.request({ method: "POST", path: ui(`membership-plans/${ID}/preview`), body: { bookingContext: { stationId: ID, players: 1, startAt: T, durationMinutes: 60 } } }));
    expect(denied.eligible).toBe(false);
    expect(denied.explanation).toMatch(/another plan is required/);
  });

  const PROGRAM = { id: ID, version: 1, name: "Play 10 get 1", thresholdMinutes: 600, rewardMinutes: 60, periodDays: 90, expiryDays: 60, repeatable: false, predicate: { all: [] }, coverage: { games: [ID], stations: [ID2] }, effectiveAt: T, archivedAt: null, createdAt: T, updatedAt: T };

  it("loyalty programs: threshold and coverage map to the UI fields, station coverage survives an update", async () => {
    expect(driftOf(respSchema("get", "loyalty-programs/{id}"), PROGRAM)).toEqual([]);
    const { wire, calls } = recorder((r) => (r.path.endsWith("/loyalty-programs") ? { items: [], nextCursor: null } : PROGRAM));
    const p = S.loyaltyProgramSchema.parse(await wire.request({ method: "GET", path: ui(`loyalty-programs/${ID}`) }));
    expect(p).toMatchObject({ name: "Play 10 get 1", paidMinutesThreshold: 600, rewardMinutes: 60, periodDays: 90, expiryDays: 60, rewardGameIds: [ID], rewardAccessoryIds: [], status: "active" });
    await wire.request({ method: "PATCH", path: ui(`loyalty-programs/${ID}`), idempotencyKey: "k", body: { name: "Play 10 get 1", periodDays: 90, expiryDays: 60, paidMinutesThreshold: 700, rewardMinutes: 60, rewardGameIds: [], rewardAccessoryIds: [ID2], expectedVersion: 1 } });
    const sent = calls.find((c) => c.method === "PATCH")!.body;
    expect(check(reqSchema("patch", "loyalty-programs/{id}"), sent)).toBeNull();
    expect(sent).toMatchObject({ thresholdMinutes: 700, coverage: { stations: [ID2], accessories: [ID2] } });
    expect((sent as { coverage: Record<string, unknown> }).coverage.games).toBeUndefined();
    await wire.request({ method: "POST", path: ui("loyalty-programs"), idempotencyKey: "k", body: { name: "New", periodDays: 30, expiryDays: 30, paidMinutesThreshold: 60, rewardMinutes: 10, rewardGameIds: [], rewardAccessoryIds: [] } });
    const created = calls.find((c) => c.method === "POST")!.body;
    expect(check(reqSchema("post", "loyalty-programs"), created)).toBeNull();
  });
});

// ---- documents with published DTOs ---------------------------------------------------------
describe("invoices, receipts, dues, invoice settings, report runs and autopay", () => {
  const LINE = { lineNo: 1, description: "Console 1, 60 min", amount: inr(30000), net: null, tax: null };
  const DOC = {
    id: ID, number: "INV-2026-000001", kind: "invoice", amount: inr(30000), total: inr(30000), issuedAt: T, customerId: ID, customer: { id: ID, displayName: "Asha" }, bookingId: ID, membershipId: null,
    paymentId: null, refundId: null, correctsInvoiceId: null, lines: [LINE], tax: null, taxInclusive: true, reason: null, reference: "BMZ-1", relatedInvoiceNumber: null,
    payments: [{ id: ID2, method: "cash", state: "captured", amount: inr(30000), utr: null, note: null, capturedAt: T, voidedAt: null, voidReason: null, version: 1, receiptId: null, receiptNumber: null, voidable: true }], paid: inr(30000), balanceDue: inr(0), paymentsAsOf: T,
    printable: { contentType: "text/plain", text: "INV-2026-000001" }, venue: { name: "Zone", taxRegistrationNumber: null },
  };
  const SUMMARY = { id: ID, number: DOC.number, kind: "invoice", amount: inr(30000), issuedAt: T, customerId: ID, bookingId: ID, membershipId: null, paymentId: null, refundId: null, correctsInvoiceId: null };

  it("the UI schemas accept exactly what the contract publishes and the wire passes them through", async () => {
    const cases: [string, string, unknown, z.ZodType][] = [
      ["get", "invoices", { items: [SUMMARY], nextCursor: null }, S.pageOf(S.invoiceSummarySchema)],
      ["get", "invoices/{id}", DOC, S.invoiceDocumentSchema],
      ["get", "payments/{id}/receipt", { ...DOC, kind: "receipt", paymentId: ID }, S.invoiceDocumentSchema],
      ["get", "bookings/{id}/invoice", { bookingId: ID, invoice: DOC, supplementaryInvoices: [], receipts: [], creditNotes: [], payments: [{ id: ID, method: "upi", state: "voided", amount: inr(10000), utr: "UTR123456", note: null, capturedAt: T, voidedAt: T, voidReason: "Wrong booking", version: 2, receiptId: ID, receiptNumber: "RCP-2026-000001", voidable: false }], balance: { billed: inr(30000), paid: inr(20000), credited: inr(0), due: inr(10000) } }, S.bookingInvoiceSchema],
      ["get", "holds", { serverNow: T, nextCursor: null, items: [{ id: ID, kind: "checkout", bookingId: null, bookingReference: null, state: "active", expiresAt: T, version: 1, quoteId: ID, customerId: ID, customerName: "Asha", stationId: ID, stationLabel: "S1", bundleName: null, startAt: T, endAt: T, total: inr(15000) }, { id: ID, kind: "booking", bookingId: ID, bookingReference: "BMZ-1", state: "active", expiresAt: T, version: 1 }] }, S.holdListSchema],
      ["get", "dues", { count: 1, totalDue: inr(10000), nextCursor: null, items: [{ bookingId: ID, bookingReference: "BMZ-1", customerId: ID, customerName: "Asha", scheduledStartAt: T, state: "live", billed: inr(30000), paid: inr(20000), credited: inr(0), due: inr(10000), paymentStatus: "partially_paid" }] }, S.duesSchema],
      ["get", "customers/{id}/dues", { customerId: ID, count: 0, totalDue: inr(0), nextCursor: null, items: [] }, S.duesSchema],
      ["get", "invoice-settings", { taxRateBps: 1800, taxRegistrationNumber: "29ABCDE1234F1Z5", version: 2, yearStartMonth: 4, taxInclusive: true, taxPlaceOfSupply: "29", taxHsnSac: "999692", taxHsnSacMembership: null, taxWarnings: [] }, S.invoiceSettingsSchema],
      ["get", "report-runs", { items: [{ id: ID, reportType: "daily_summary", businessDate: "2026-03-01", revision: 1, status: "succeeded", rowCount: 4, checksum: "ab", createdAt: T, venueId: VENUE }], nextCursor: null }, S.pageOf(S.reportRunSchema)],
      ["get", "report-runs/{id}", { id: ID, reportType: "daily_summary", businessDate: "2026-03-01", revision: 1, latestRevision: 2, status: "succeeded", rowCount: 4, checksum: "ab", content: { a: 1 }, createdAt: T, venueId: VENUE }, S.reportRunDetailSchema],
      ["get", "memberships/{id}/autopay", { membershipId: ID, autopayActive: true, consent: { id: ID, revokedAt: null }, items: [{ id: ID, state: "failed", amount: inr(99900), attempts: 2, consentId: ID, createdAt: T, customerId: ID, failureReason: "declined", newMembershipId: null, paymentId: null, paymentOrderId: null, periodStart: T, sourceMembershipId: ID, updatedAt: T, version: 1 }] }, S.membershipAutopaySchema],
    ];
    for (const [method, path, fixture, schema] of cases) {
      expect(check(respSchema(method, path), fixture), path).toBeNull();
      const { wire, calls } = recorder(() => fixture);
      const concrete = path.replace("{id}", ID);
      const out = await wire.request({ method: "GET", path: ui(concrete) });
      expect(calls[0].path, path).toBe(wirePath(concrete));
      expect(schema.safeParse(out).success, path).toBe(true);
    }
  });

  it("invoice settings update sends the published body, including the GST fields, and never a tax exclusive flag", async () => {
    const body = { taxRateBps: 500, taxRegistrationNumber: "29ABCDE1234F1Z5", yearStartMonth: 4, taxInclusive: true, taxPlaceOfSupply: "29", taxHsnSac: "999692", taxHsnSacMembership: null, expectedVersion: 2 };
    expect(check(reqSchema("patch", "invoice-settings"), body)).toBeNull();
    const out = { taxRateBps: 500, taxRegistrationNumber: "29ABCDE1234F1Z5", version: 3, yearStartMonth: 4, taxInclusive: true, taxPlaceOfSupply: "29", taxHsnSac: "999692", taxHsnSacMembership: null, taxWarnings: ["HSN or SAC code is not set"] };
    expect(check(respSchema("patch", "invoice-settings"), out)).toBeNull();
    const { wire, calls } = recorder(() => out);
    expect(S.invoiceSettingsSchema.parse(await wire.request({ method: "PATCH", path: ui("invoice-settings"), body, idempotencyKey: "k" }))).toMatchObject({ version: 3, taxWarnings: ["HSN or SAC code is not set"] });
    expect(calls[0]).toMatchObject({ method: "PATCH", path: wirePath("invoice-settings"), body });
  });

  it("administrator password reset and dues collection use the published paths", async () => {
    expect(Object.keys(spec.paths)).toEqual(expect.arrayContaining(["/api/v1/admin/venues/{venueId}/admins/{userId}/password-reset", "/api/v1/admin/venues/{venueId}/customers/{id}/dues/collect"]));
    const reset = { userId: ID, temporaryPassword: ["tmp", "Pass", "1"].join("-"), sessionsRevoked: 2, expiresAt: "2026-01-02T10:00:00.000Z" };
    expect(check(respSchema("post", "admins/{userId}/password-reset"), reset)).toBeNull();
    expect(S.adminPasswordResetSchema.parse(reset).expiresAt).toBe("2026-01-02T10:00:00.000Z");
    const { wire, calls } = recorder(() => reset);
    await wire.request({ method: "POST", path: ui(`admins/${ID}/password-reset`), body: { reason: "forgot" } });
    expect(calls[0].path).toBe(wirePath(`admins/${ID}/password-reset`));
    expect(check(reqSchema("post", "admins/{userId}/password-reset"), calls[0].body)).toBeNull();
  });

  it("every mapped UI endpoint is a published operation", () => {
    const published = Object.keys(spec.paths).map((p) => p.replace("/api/v1/admin/venues/{venueId}/", ""));
    for (const p of ["bookings", "attention", "live-floor", "calendar", "payments", "refunds", "expenses", "daily-closing/{date}", "reports", "exports", "membership-plans", "loyalty-programs", "customers/{id}/ledger", "customers/{id}/rewards", "invoices", "dues", "invoice-settings", "report-runs", "exports/{id}/download", "memberships/{id}/autopay"]) {
      expect(published, p).toContain(p);
    }
  });
});
