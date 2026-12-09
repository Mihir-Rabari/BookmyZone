import { describe, expect, it } from "vitest";
import { exerciseAllEndpoints } from "@/test/exercise";
import { createApiClient } from "../client";
import { ApiError } from "../errors";
import { MOCK_CHECKIN_CODE, MOCK_CREDENTIALS, createMockTransport } from "./index";

const authed = () => createApiClient(createMockTransport({ authenticated: true }));

describe("mock adapter contract shape", () => {
  it("serves every ApiClient endpoint with responses that satisfy the zod contract", async () => {
    await expect(exerciseAllEndpoints(authed())).resolves.toBeUndefined();
  });

  it("requires authentication", async () => {
    const api = createApiClient(createMockTransport());
    await expect(api.liveFloor.get("v-1")).rejects.toMatchObject({ status: 401, code: "AUTH_REQUIRED" });
    await expect(api.auth.session()).rejects.toMatchObject({ status: 401 });
  });

  it("login then MFA yields a session", async () => {
    const api = createApiClient(createMockTransport());
    await expect(api.auth.login({ email: "x@y.z", password: "bad" })).rejects.toMatchObject({ status: 401 });
    expect(await api.auth.login({ email: MOCK_CREDENTIALS.email, password: MOCK_CREDENTIALS.password })).toEqual({ status: "mfa_required" });
    await expect(api.auth.session()).rejects.toMatchObject({ code: "MFA_REQUIRED" });
    await expect(api.auth.verifyMfa({ code: "000000" })).rejects.toMatchObject({ fieldErrors: { code: expect.any(Array) } });
    const s = await api.auth.verifyMfa({ code: MOCK_CREDENTIALS.mfaCode });
    expect(s.user.role).toBe("owner");
  });

  it("scopes data to the venue", async () => {
    await expect(authed().resources.list("other-venue", "customers")).rejects.toMatchObject({ status: 404 });
  });

  it("paginates with cursors", async () => {
    const api = authed();
    const first = await api.resources.list("v-1", "customers", { limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBe("2");
    const second = await api.resources.list("v-1", "customers", { limit: 2, cursor: first.nextCursor! });
    expect(second.items[0].id).not.toBe(first.items[0].id);
  });

  it("enforces Idempotency-Key and replays identical requests", async () => {
    const t = createMockTransport({ authenticated: true });
    const path = "/api/v1/venues/v-1/games";
    await expect(t.request({ method: "POST", path, body: { name: "G" } })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const a = (await t.request({ method: "POST", path, body: { name: "G" }, idempotencyKey: "k" })) as { id: string };
    const b = (await t.request({ method: "POST", path, body: { name: "G" }, idempotencyKey: "k" })) as { id: string };
    expect(b.id).toBe(a.id);
    await expect(t.request({ method: "POST", path, body: { name: "Other" }, idempotencyKey: "k" })).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_MISMATCH" });
  });

  it("rejects stale expectedVersion with VERSION_CONFLICT and validates fields", async () => {
    const api = authed();
    const g = (await api.resources.list("v-1", "games")).items[0];
    await expect(api.resources.update("v-1", "games", g.id, { name: "x" }, { idempotencyKey: "a", expectedVersion: 99 })).rejects.toMatchObject({ status: 409, code: "VERSION_CONFLICT" });
    await expect(api.resources.create("v-1", "games", { name: "" }, { idempotencyKey: "b" })).rejects.toMatchObject({ status: 400, fieldErrors: { name: expect.any(Array) } });
  });

  it("detects competing bookings for the same station slot", async () => {
    const api = authed();
    const start = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const q1 = await api.quotes.create("v-1", { customerId: "c-1", stationId: "st-2", players: 2, gameId: "g-2", startAt: start, durationMinutes: 60 });
    const q2 = await api.quotes.create("v-1", { customerId: "c-2", stationId: "st-2", players: 2, gameId: "g-2", startAt: start, durationMinutes: 60 });
    await api.bookings.create("v-1", { quoteId: q1.quoteId, paymentMethod: "cash", expectedQuoteTotal: q1.total }, { idempotencyKey: "one" });
    const err = await api.bookings.create("v-1", { quoteId: q2.quoteId, paymentMethod: "cash", expectedQuoteTotal: q2.total }, { idempotencyKey: "two" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: "STATION_CONFLICT" });
  });

  it("a booking made in the New booking form needs the customer code to check in", async () => {
    const api = authed();
    const start = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const q = await api.quotes.create("v-1", { customerId: "c-1", stationId: "st-2", players: 2, gameId: "g-2", startAt: start, durationMinutes: 60 });
    const { booking } = await api.bookings.create("v-1", { quoteId: q.quoteId, paymentMethod: "cash", expectedQuoteTotal: q.total }, { idempotencyKey: "code-1" });
    expect(booking.requiresCheckinCode).toBe(true);
    const at = new Date().toISOString();
    await expect(api.bookings.checkIn("v-1", booking.id, { actualArrivalAt: at }, { idempotencyKey: "ci-0", expectedVersion: booking.version })).rejects.toMatchObject({ status: 400, code: "INVALID_INPUT" });
    await expect(api.bookings.checkIn("v-1", booking.id, { actualArrivalAt: at, code: "000000" }, { idempotencyKey: "ci-1", expectedVersion: booking.version })).rejects.toMatchObject({ status: 400 });
    const ok = await api.bookings.checkIn("v-1", booking.id, { actualArrivalAt: at, code: MOCK_CHECKIN_CODE }, { idempotencyKey: "ci-2", expectedVersion: booking.version });
    expect(ok.booking.state).toBe("live");
  });

  it("razorpay is refused while disabled,and upi bookings wait for a confirmation with a UTR", async () => {
    const api = authed();
    const start = new Date(Date.now() + 4 * 86_400_000).toISOString();
    const q = await api.quotes.create("v-1", { customerId: "c-1", stationId: "st-1", players: 2, gameId: "g-2", startAt: start, durationMinutes: 60 });
    await expect(api.bookings.create("v-1", { quoteId: q.quoteId, paymentMethod: "razorpay", expectedQuoteTotal: q.total }, { idempotencyKey: "rz" })).rejects.toMatchObject({ code: "PAYMENT_METHOD_DISABLED" });
    expect(await api.venuePayments.methods("v-1")).toEqual(["cash", "upi"]);
    const r = await api.bookings.create("v-1", { quoteId: q.quoteId, paymentMethod: "upi", expectedQuoteTotal: q.total }, { idempotencyKey: "up" });
    expect(r.booking.state).toBe("pending_payment");
    expect(r.booking.permittedActions).toContain("confirm_payment");
    expect((await api.attention.list("v-1", { state: "open", kind: "payment_confirmation" })).items).toHaveLength(1);
    await expect(api.bookings.confirmPayment("v-1", r.booking.id, { utr: "ab" }, { idempotencyKey: "c0", expectedVersion: r.booking.version })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const ok = await api.bookings.confirmPayment("v-1", r.booking.id, { utr: "utr123456", note: "paid" }, { idempotencyKey: "c1", expectedVersion: r.booking.version });
    expect(ok.booking.state).toBe("confirmed");
    expect(ok.booking.payment).toEqual({ confirmed: true, status: "paid", utr: "UTR123456", note: "paid" });
    expect((await api.attention.list("v-1", { state: "open", kind: "payment_confirmation" })).items).toHaveLength(0);
  });

  it("free-search hides a station that is booked for the window", async () => {
    const api = authed();
    const seeded = (await api.bookings.get("v-1", "bk-1")).booking;
    const during = new Date(new Date(seeded.currentStartAt).getTime() + 10 * 60_000).toISOString();
    const r = await api.stations.freeSearch("v-1", { startAt: during, durationMinutes: 30 });
    expect(r.stations.map((s) => s.id)).not.toContain(seeded.stationId);
    expect(r.stations.length).toBeGreaterThan(0);
  });

  it("allows only one shift per booking", async () => {
    const api = authed();
    const b = (await api.bookings.get("v-1", "bk-2")).booking;
    const s1 = await api.bookings.shift("v-1", "bk-2", { startAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), reason: "r" }, { idempotencyKey: "s1", expectedVersion: b.version });
    expect(s1.shiftUid).toBeTruthy();
    await expect(api.bookings.shift("v-1", "bk-2", { startAt: new Date(Date.now() + 6 * 86_400_000).toISOString(), reason: "r" }, { idempotencyKey: "s2", expectedVersion: s1.booking.version })).rejects.toMatchObject({ code: "SHIFT_LIMIT" });
  });
});
