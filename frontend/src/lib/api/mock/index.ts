/**
 * In-memory mock Transport for DEV and TESTS ONLY (NEXT_PUBLIC_API_MODE=mock).
 * It enforces the same contract rules as the real API where practical:
 * Idempotency-Key, expectedVersion, state transitions, error envelope and codes.
 * It is never reachable from a production build (see src/lib/api/index.ts).
 */
import { stableStringify } from "../idempotency";
import { ApiError } from "../errors";
import type { Transport, TransportRequest } from "../transport";
import { money } from "@/lib/formatting";
import { fitsStation, gameAcceptsAccessory } from "@/lib/compat";
import { emptyScope, scopeOverlap, type PoolScope } from "@/lib/loyalty-scope";
import type * as S from "../schemas";
import { RESOURCE_KINDS } from "../schemas";
import { createSeed, type MockDb } from "./seed";
import { previewPlan, validatePlanInput } from "./membership-eval";

/** A second administrator the mock lets you reset (the backend refuses a reset of your own account). */
export const MOCK_OTHER_ADMIN_ID = "00000000-0000-4000-8000-0000000000a2";
export const MOCK_OTHER_ADMIN_EMAIL = "other-admin@bookmyzone.test";
export const MOCK_CREDENTIALS = { email: "admin@bookmyzone.test", password: "demo-password", mfaCode: "123456" } as const;
const SESSION_KEY = "bmz-mock-session";

const err = (status: number, code: string, message: string, fieldErrors?: Record<string, string[]>) =>
  new ApiError({ status, code, message, fieldErrors, correlationId: `mock-${Math.random().toString(36).slice(2, 10)}` });

type Ctx = { db: MockDb; params: Record<string, string>; query: Record<string, string>; body: Record<string, unknown>; req: TransportRequest };
type Handler = (c: Ctx) => unknown;
interface Route { method: string; re: RegExp; keys: string[]; handler: Handler }

const iso = (d: Date) => d.toISOString();
/** Mock customer codes (the real server issues a random 6 digits per booking and never sends it to admins). */
export const MOCK_CHECKIN_CODE = "482913";
const MOCK_CHECKIN_CODES = new Map<string, string>();
const addMin = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

/** Undefined entries must not override the empty scope: a missing list means no restriction. */
const withDefaults = (p: Partial<PoolScope>): PoolScope => {
  const d = emptyScope();
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, (p as Record<string, unknown>)[k] ?? v])) as unknown as PoolScope;
};

const pickScope = (p: Partial<S.LoyaltyPool>): Partial<PoolScope> => ({
  includedStationTypeIds: p.includedStationTypeIds, excludedStationTypeIds: p.excludedStationTypeIds, includedGameIds: p.includedGameIds, excludedGameIds: p.excludedGameIds,
  includedAccessoryIds: p.includedAccessoryIds, excludedAccessoryIds: p.excludedAccessoryIds, minPlayers: p.minPlayers, maxPlayers: p.maxPlayers,
});

function compile(method: string, pattern: string, handler: Handler): Route {
  const keys: string[] = [];
  const re = new RegExp("^" + pattern.replace(/:([A-Za-z]+)/g, (_m, k) => (keys.push(k), "([^/]+)")) + "$");
  return { method, re, keys, handler };
}

export interface MockOptions {
  now?: () => Date;
  /** Artificial latency in ms (default 0). */
  latencyMs?: number;
  /** Start authenticated (tests). Defaults to reading sessionStorage. */
  authenticated?: boolean;
}

export function createMockTransport(opts: MockOptions = {}): Transport {
  const now = opts.now ?? (() => new Date());
  const db = createSeed(now);
  const storage = typeof window !== "undefined" ? window.sessionStorage : undefined;
  let authState: "none" | "mfa" | "ok" =
    opts.authenticated ? "ok" : ((storage?.getItem(SESSION_KEY) as "mfa" | "ok" | null) ?? "none");
  const setAuth = (s: typeof authState) => {
    authState = s;
    if (!storage) return;
    if (s === "none") storage.removeItem(SESSION_KEY);
    else storage.setItem(SESSION_KEY, s);
  };
  const id = (p: string) => `${p}-${++db.seq}`;
  const session: S.Session = {
    user: { id: "u-1", name: "Demo Admin", email: MOCK_CREDENTIALS.email, role: "owner" },
    venues: [{ id: "v-1", name: "BookMyZone Demo Venue", timezone: "Asia/Kolkata" }],
    mfaVerified: true,
  };
  /** Temporary password issued to the other administrator; signing in with it starts a session that must change it first. */
  let tempIssued: { password: string; expiresAt: Date } | null = null;
  const audit = (action: string, entityType: string, entityId: string, reason: string | null = null) =>
    db.audit.unshift({ id: id("aud"), at: iso(now()), actor: session.user.name, action, entityType, entityId, reason, correlationId: id("corr") });

  const page = <T,>(items: T[], c: Ctx): S.Page<T> => {
    const limit = Math.min(Number(c.query.limit ?? 50) || 50, 100);
    const start = Number(c.query.cursor ?? 0) || 0;
    const slice = items.slice(start, start + limit);
    return { items: slice, nextCursor: start + limit < items.length ? String(start + limit) : null };
  };
  /** A reason is never mandatory: the trimmed text, or null when absent or blank. */
  const optReason = (c: Ctx): string | null => (typeof c.body.reason === "string" && c.body.reason.trim() ? c.body.reason.trim() : null);
  const reqStr = (c: Ctx, k: string): string => {
    const v = c.body[k];
    if (typeof v !== "string" || v.trim() === "") throw err(400, "INVALID_INPUT", "Invalid input", { [k]: ["This field is required"] });
    return v;
  };
  const checkVersion = (c: Ctx, entity: { version: number }) => {
    const ev = c.body.expectedVersion;
    if (typeof ev !== "number") throw err(400, "INVALID_INPUT", "expectedVersion is required", { expectedVersion: ["Required"] });
    if (ev !== entity.version) throw err(409, "VERSION_CONFLICT", "The record was changed by someone else");
  };
  const bump = (e: { version: number }) => { e.version += 1; };
  const find = <T extends { id: string }>(list: T[], itemId: string): T => {
    const f = list.find((x) => x.id === itemId);
    if (!f) throw err(404, "NOT_FOUND", "Not found");
    return f;
  };

  const actionsFor = (b: S.Booking): string[] =>
    ({
      pending_payment: b.paymentMethod === "upi" ? ["cancel", "confirm_payment"] : ["cancel"],
      confirmed: ["check_in", "shift", "cancel", "no_show"],
      live: ["complete_session", ...(new Date(b.currentEndAt).getTime() > now().getTime() ? ["end_early"] : []), "extend_session", "change_game", "add_bar_order"],
      released_attention: ["adjust_arrival", "shift", "cancel", "no_show"],
      completed: [],
      cancelled: [],
      no_show: [],
      expired: [],
    })[b.state];
  /** Same rule as the backend: payment status follows the money (captured payments against the total), plus awaiting_confirmation while a booking is pending. */
  const syncPayment = (b: S.Booking) => {
    if (!b.payment) return;
    const total = BigInt(b.total?.amountMinor ?? "0");
    const kept = db.payments.filter((p) => p.bookingId === b.id && ["captured", "partial_refund"].includes(p.status)).reduce((a, p) => a + BigInt(p.amount.amountMinor), 0n);
    b.payment.status = b.state === "pending_payment" ? "awaiting_confirmation" : (b.state === "cancelled" || b.state === "expired") && kept === 0n ? "nothing_due" : total === 0n ? "nothing_due" : kept >= total ? "paid" : kept > 0n ? "part_paid" : "unpaid";
    b.payment.confirmed = !["pending_payment", "expired", "cancelled"].includes(b.state) && kept >= total;
  };
  const refreshActions = (b: S.Booking) => {
    b.permittedActions = actionsFor(b);
    syncPayment(b);
    // A running session with money owed offers Mark collected and shows an Unpaid badge (never an attention case).
    b.due = null;
    if (b.state === "live" && b.total) {
      const paid = db.payments.filter((p) => p.bookingId === b.id && p.status === "captured").reduce((s, p) => s + BigInt(p.amount.amountMinor), 0n);
      const left = BigInt(b.total.amountMinor) - paid;
      if (left > 0n) { b.due = money(left, b.total.currency); b.permittedActions = [...b.permittedActions, "collect_payment"]; }
    }
    return b;
  };
  db.bookings.forEach(refreshActions);

  const overlaps = (stationId: string, start: Date, end: Date, ignoreId?: string) =>
    db.bookings.some(
      (b) =>
        b.id !== ignoreId &&
        b.stationId === stationId &&
        ["confirmed", "live", "pending_payment"].includes(b.state) &&
        new Date(b.currentStartAt) < end &&
        new Date(b.currentEndAt) > start,
    ) ||
    db.collections.maintenance.some(
      (m) => m.status === "active" && m.stationId === stationId && new Date(m.startAt) < end && new Date(m.endAt) > start,
    );

  const startSession = (b: S.Booking, at: Date, earlyStartMinutes: number | null = null) => {
    db.sessions.push({ earlyStartMinutes,
      id: id("se"), version: 1, bookingId: b.id, stationId: b.stationId, stationName: b.stationName,
      customerName: b.customerName, state: "live", startedAt: iso(at), endedAt: null, reservedMinutes: b.durationMinutes, actualMinutes: null,
    });
  };
  const bookingResult = (b: S.Booking, extra: Record<string, unknown> = {}) => ({ booking: refreshActions(b), ...extra });

  const V = "/api/v1/venues/:venueId";
  const routes: Route[] = [];
  const r = (method: string, p: string, h: Handler) => routes.push(compile(method, p, h));

  // ---- auth ----
  r("GET", "/api/auth/get-session", () => {
    if (authState !== "ok") throw err(401, authState === "mfa" ? "MFA_REQUIRED" : "AUTH_REQUIRED", "Not signed in");
    return session;
  });
  r("POST", "/api/auth/sign-in/email", (c) => {
    if (tempIssued && c.body.email === MOCK_OTHER_ADMIN_EMAIL && c.body.password === tempIssued.password) {
      if (now().getTime() >= tempIssued.expiresAt.getTime()) throw err(403, "TEMP_PASSWORD_EXPIRED", "The temporary password has expired; ask an administrator for a new one");
      session.mustChangePassword = true;
      setAuth("ok");
      return { status: "ok", session };
    }
    if (c.body.email !== MOCK_CREDENTIALS.email || c.body.password !== MOCK_CREDENTIALS.password)
      throw err(401, "AUTH_REQUIRED", "Invalid email or password");
    setAuth("mfa");
    return { status: "mfa_required" };
  });
  r("POST", "/api/auth/two-factor/verify-totp", (c) => {
    if (authState === "none") throw err(401, "AUTH_REQUIRED", "Sign in first");
    if (c.body.code !== MOCK_CREDENTIALS.mfaCode) throw err(422, "INVALID_INPUT", "Invalid code", { code: ["The code is not correct"] });
    setAuth("ok");
    session.mfaVerified = true;
    return session;
  });
  // TOTP enrollment (Better Auth two-factor plugin shapes). Demo secret only, never a real credential.
  const requirePassword = (c: { body: Record<string, unknown> }) => {
    if (authState !== "ok") throw err(401, "AUTH_REQUIRED", "Sign in first");
    if (c.body.password !== MOCK_CREDENTIALS.password) throw err(400, "INVALID_INPUT", "Invalid password", { password: ["The password is not correct"] });
  };
  const MOCK_TOTP_URI = `otpauth://totp/BookMyZone:${MOCK_CREDENTIALS.email}?secret=JBSWY3DPEHPK3PXP&issuer=BookMyZone`;
  r("POST", "/api/auth/two-factor/enable", (c) => {
    requirePassword(c);
    return { totpURI: MOCK_TOTP_URI, backupCodes: ["a1b2c-d3e4f", "g5h6i-j7k8l", "m9n0o-p1q2r", "s3t4u-v5w6x"] };
  });
  r("POST", "/api/auth/two-factor/get-totp-uri", (c) => {
    requirePassword(c);
    return { totpURI: MOCK_TOTP_URI };
  });
  r("POST", "/api/auth/two-factor/disable", (c) => {
    requirePassword(c);
    session.mfaVerified = false;
    return { ok: true };
  });
  r("POST", "/api/auth/sign-out", () => { session.mustChangePassword = false; setAuth("none"); return { ok: true }; });
  r("POST", "/api/auth/change-password", (c) => {
    if (authState !== "ok") throw err(401, "AUTH_REQUIRED", "Sign in first");
    const current = session.mustChangePassword && tempIssued ? tempIssued.password : MOCK_CREDENTIALS.password;
    if (c.body.currentPassword !== current) throw err(400, "INVALID_INPUT", "Invalid password", { currentPassword: ["The current password is not correct"] });
    const next = c.body.newPassword;
    if (typeof next !== "string" || next.length < 12) throw err(400, "INVALID_INPUT", "Invalid input", { newPassword: ["Use at least 12 characters"] });
    if (next === current) throw err(400, "INVALID_INPUT", "Invalid input", { newPassword: ["Choose a password different from the current one"] });
    if (session.mustChangePassword) { session.mustChangePassword = false; tempIssued = null; }
    return { ok: true };
  });
  r("POST", "/api/auth/request-password-reset", () => ({ ok: true }));
  r("POST", "/api/auth/reset-password", (c) => {
    if (typeof c.body.newPassword !== "string" || c.body.newPassword.length < 8)
      throw err(400, "INVALID_INPUT", "Invalid input", { password: ["Use at least 8 characters"] });
    return { ok: true };
  });

  // ---- generic resources ----
  const defaultsFor = (kind: S.ResourceKind, input: Record<string, unknown>) => {
    const num = (k: string, d: number) => (typeof input[k] === "number" ? (input[k] as number) : d);
    const str = (k: string, d: string | null) => (typeof input[k] === "string" ? (input[k] as string) : d);
    switch (kind) {
      case "customers": return { uid: `BMZ-C${String(db.seq).padStart(4, "0")}`, phone: str("phone", "") ?? "", email: str("email", null), defaultPlanName: "Standard (free)", totalSpend: money(0), bookingCount: 0 };
      case "station-types": return { capacity: num("capacity", 1), description: str("description", null) };
      case "stations": return { stationTypeId: str("stationTypeId", "") ?? "", extraStationTypeIds: Array.isArray(input.extraStationTypeIds) ? input.extraStationTypeIds : [], capacity: num("capacity", 1), online: input.online !== false };
      case "games": return { compatibleStationIds: Array.isArray(input.compatibleStationIds) ? input.compatibleStationIds : [], compatibleStationTypeIds: Array.isArray(input.compatibleStationTypeIds) ? input.compatibleStationTypeIds : [], compatibleAccessoryIds: Array.isArray(input.compatibleAccessoryIds) ? input.compatibleAccessoryIds : [] };
      case "accessories": return { stockTotal: num("stockTotal", 0), pricingMode: input.pricingMode === "free" || input.pricingMode === "own" ? input.pricingMode : "addon", ...(Array.isArray(input.compatibleStationTypeIds) ? { compatibleStationTypeIds: input.compatibleStationTypeIds } : {}), ...(Array.isArray(input.compatibleStationIds) ? { compatibleStationIds: input.compatibleStationIds } : {}) };
      case "assets": return { categoryId: str("categoryId", "") ?? "", serialNumber: str("serialNumber", null), condition: str("condition", "new"), warrantyUntil: str("warrantyUntil", null) };
      case "maintenance": return { stationId: str("stationId", null), assetId: str("assetId", null), startAt: str("startAt", iso(now())), endAt: str("endAt", iso(addMin(now(), 60))), note: str("note", null) };
      case "membership-plans": {
        const rules = Array.isArray(input.rules) ? (input.rules as S.MembershipRule[]).map((x, i) => ({ ...x, id: x.id ?? `rule-${db.seq}-${i + 1}` })) : [];
        return { price: money(String(input.priceMinor ?? 0)), validityDays: num("validityDays", 30), includedMinutes: num("includedMinutes", 0), exclusiveAccess: input.exclusiveAccess === true, stackable: input.stackable === true, priority: num("priority", 0), ruleCount: rules.length, renewable: input.renewable === true, rules };
      }
      case "loyalty-programs": return { periodDays: num("periodDays", 90), expiryDays: num("expiryDays", 60), paidMinutesThreshold: num("paidMinutesThreshold", 600), rewardMinutes: num("rewardMinutes", 60), rewardGameIds: Array.isArray(input.rewardGameIds) ? input.rewardGameIds : [], rewardAccessoryIds: Array.isArray(input.rewardAccessoryIds) ? input.rewardAccessoryIds : [] };
      case "expenses": return { category: str("category", "general") ?? "general", amount: money(typeof input.amountMinor === "string" && /^\d+$/.test(input.amountMinor) ? input.amountMinor : num("amountMinor", 0)), incurredOn: str("incurredOn", iso(now()).slice(0, 10)), note: str("note", null), method: input.method === "upi" || input.method === "razorpay" ? input.method : "cash" };
      case "bundles": return { stationIds: Array.isArray(input.stationIds) ? input.stationIds : [], playerCount: num("playerCount", 2), ratePerHourMinor: num("ratePerHourMinor", 0), halfHourPriceMinor: typeof input.halfHourPriceMinor === "number" ? input.halfHourPriceMinor : null, allowAccessory: input.allowAccessory === true };
      case "loyalty-pools": {
        const ids = (k: string) => (Array.isArray(input[k]) ? (input[k] as string[]) : []);
        return {
          thresholdHours: num("thresholdHours", 10), rewardHours: num("rewardHours", 1), repeatsPerMonth: typeof input.repeatsPerMonth === "number" ? input.repeatsPerMonth : null, expiryDays: num("expiryDays", 90),
          includedStationTypeIds: ids("includedStationTypeIds"), excludedStationTypeIds: ids("excludedStationTypeIds"), includedGameIds: ids("includedGameIds"), excludedGameIds: ids("excludedGameIds"),
          includedAccessoryIds: ids("includedAccessoryIds"), excludedAccessoryIds: ids("excludedAccessoryIds"), minPlayers: num("minPlayers", 1), maxPlayers: typeof input.maxPlayers === "number" ? input.maxPlayers : null,
          priority: num("priority", 100), active: input.active !== false,
        };
      }
      default: return {};
    }
  };
  /** Two active loyalties at the same priority that can match one booking cannot be saved (the backend refuses them too). */
  const assertNoPoolTie = (input: Record<string, unknown>, existing: S.LoyaltyPool | undefined) => {
    const merged = { ...(existing ?? {}), ...input } as Partial<S.LoyaltyPool>;
    if (merged.active === false) return;
    const draft = withDefaults(pickScope(merged));
    const priority = merged.priority ?? 100;
    const clash = poolList().filter((p) => p.active && p.id !== existing?.id && p.priority === priority && scopeOverlap(draft, p, scopeUniverse()).overlaps);
    if (clash.length) throw err(400, "INVALID_INPUT", `This loyalty overlaps ${clash.map((x) => x.name).join(", ")} at the same priority. Give one of them a higher priority or narrow what it covers.`, { priority: ["Overlaps another loyalty at the same priority"] });
  };
  // ---- loyalties: overlap preview and removal impact (the backend answers these from the real data) ----
  const poolList = () => db.collections["loyalty-pools"] as unknown as S.LoyaltyPool[];
  const scopeUniverse = () => ({
    stationTypeIds: (db.collections["station-types"] as unknown as { id: string }[]).map((x) => x.id),
    gameIds: (db.collections["games"] as unknown as { id: string }[]).map((x) => x.id),
  });
  r("POST", `${V}/loyalty-pools/preview`, (c) => {
    const base = typeof c.body.id === "string" ? poolList().find((p) => p.id === c.body.id) : undefined;
    const pick = <T,>(k: keyof S.LoyaltyPool, d: T): T => (k in c.body ? (c.body[k] as T) : base ? (base[k] as T) : d);
    const draft = {
      ...emptyScope(),
      includedStationTypeIds: pick("includedStationTypeIds", [] as string[]), excludedStationTypeIds: pick("excludedStationTypeIds", [] as string[]),
      includedGameIds: pick("includedGameIds", [] as string[]), excludedGameIds: pick("excludedGameIds", [] as string[]),
      includedAccessoryIds: pick("includedAccessoryIds", [] as string[]), excludedAccessoryIds: pick("excludedAccessoryIds", [] as string[]),
      minPlayers: pick("minPlayers", 1), maxPlayers: pick<number | null>("maxPlayers", null),
    };
    const priority = pick("priority", 100);
    const overlaps = pick("active", true)
      ? poolList().filter((p) => p.active && p.id !== base?.id).flatMap((p) => {
          const x = scopeOverlap(draft, p, scopeUniverse());
          return x.overlaps ? [{ poolId: p.id, name: p.name, priority: p.priority, resolution: priority > p.priority ? "wins" : (priority < p.priority ? "loses" : "tie"), sharedStationTypeIds: x.sharedStationTypeIds, sharedPlayers: x.sharedPlayers, sharedGames: x.sharedGames }] : [];
        })
      : [];
    return { overlaps, blocking: overlaps.some((o) => o.resolution === "tie") };
  });
  r("GET", `${V}/loyalty-pools/:id/impact`, (c) => {
    const p = find(poolList(), c.params.id);
    return { poolId: p.id, name: p.name, month: iso(now()).slice(0, 7), customersWithProgress: 0, hoursCountedThisMonth: 0, customersWithFreeHours: 0, freeHoursAvailable: 0, bookingsHoldingFreeHours: 0, reservedFreeHours: 0 };
  });

  for (const kind of RESOURCE_KINDS) {
    const list = () => db.collections[kind] as unknown as Array<{ id: string; version: number; name: string; status: string; updatedAt: string }>;
    r("GET", `${V}/${kind}`, (c) => {
      const q = (c.query.q ?? "").toLowerCase();
      const items = list().filter((x) => (!c.query.status || x.status === c.query.status) && (!q || x.name.toLowerCase().includes(q)));
      return page(items, c);
    });
    r("GET", `${V}/${kind}/:id`, (c) => find(list(), c.params.id));
    r("POST", `${V}/${kind}`, (c) => {
      const name = reqStr(c, kind === "expenses" ? "category" : "name");
      if (kind === "loyalty-pools") assertNoPoolTie(c.body, undefined);
      if (kind === "membership-plans") { const fe = validatePlanInput(c.body); if (fe) throw err(422, "INVALID_INPUT", "Invalid input", fe); }
      const t = iso(now());
      const entity = { id: id(kind.slice(0, 3)), version: 1, name, status: "active", createdAt: t, updatedAt: t, ...defaultsFor(kind, c.body) };
      list().push(entity);
      audit("create", kind, entity.id);
      return entity;
    });
    r("PATCH", `${V}/${kind}/:id`, (c) => {
      const e = find(list(), c.params.id);
      checkVersion(c, e);
      if (e.status === "archived") throw err(422, "RESOURCE_INACTIVE", "Archived records cannot be edited");
      const { expectedVersion: _ev, ...patch } = c.body;
      void _ev;
      if (kind === "loyalty-pools") assertNoPoolTie(patch, e as unknown as S.LoyaltyPool);
      if ("name" in patch && (typeof patch.name !== "string" || !patch.name.trim())) throw err(400, "INVALID_INPUT", "Invalid input", { name: ["Name is required"] });
      if (kind === "membership-plans") {
        const fe = validatePlanInput(patch);
        if (fe) throw err(422, "INVALID_INPUT", "Invalid input", fe);
        if (Array.isArray(patch.rules)) {
          const rules = (patch.rules as S.MembershipRule[]).map((x, i) => ({ ...x, id: x.id ?? `rule-${db.seq}-${i + 1}` }));
          Object.assign(patch, { rules, ruleCount: rules.length });
        }
        if (patch.priceMinor !== undefined) { Object.assign(patch, { price: money(String(patch.priceMinor)) }); delete patch.priceMinor; }
      }
      Object.assign(e, patch, { updatedAt: iso(now()) });
      bump(e);
      audit("update", kind, e.id);
      return e;
    });
    for (const [verb, to] of [["archive", "archived"], ["restore", "active"]] as const) {
      r("POST", `${V}/${kind}/:id/${verb}`, (c) => {
        const e = find(list(), c.params.id);
        checkVersion(c, e);
        // A removed loyalty leaves the list (the backend keeps free hours it already granted redeemable).
        if (kind === "loyalty-pools") {
          if (verb === "restore") throw err(422, "RESOURCE_INACTIVE", "A removed loyalty cannot be restored");
          const at = poolList().findIndex((x) => x.id === e.id);
          if (at >= 0) poolList().splice(at, 1);
          audit(verb, kind, e.id);
          return e;
        }
        e.status = to;
        e.updatedAt = iso(now());
        bump(e);
        audit(verb, kind, e.id);
        return e;
      });
    }
  }

  // ---- venue payment methods, free stations ----
  r("GET", V, () => ({ paymentMethods: ["cash", "upi"] }));
  r("POST", `${V}/stations/free-search`, (c) => {
    const startAt = new Date(String(c.body.startAt));
    const end = addMin(startAt, Number(c.body.durationMinutes));
    const players = Number(c.body.players ?? 1);
    const game = typeof c.body.gameId === "string" ? db.collections.games.find((g) => g.id === c.body.gameId) : undefined;
    const acc = typeof c.body.accessoryId === "string" ? db.collections.accessories.find((a) => a.id === c.body.accessoryId) : undefined;
    const stations = db.collections.stations
      .filter((s) => s.status === "active" && s.online && s.capacity >= players && !overlaps(s.id, startAt, end))
      .filter((s) => !c.body.stationTypeId || s.stationTypeId === c.body.stationTypeId || s.extraStationTypeIds?.includes(String(c.body.stationTypeId)))
      .filter((s) => fitsStation(game, s))
      .filter((s) => fitsStation(acc, s))
      .filter(() => {
        if (!acc) return true;
        const used = db.bookings.filter((b) => b.accessoryId === acc.id && ["confirmed", "live", "pending_payment"].includes(b.state) && new Date(b.currentStartAt) < end && new Date(b.currentEndAt) > startAt).length;
        return used < acc.stockTotal;
      })
      .map((s) => ({ id: s.id, name: s.name, capacity: s.capacity, stationTypeId: s.stationTypeId, extraStationTypeIds: s.extraStationTypeIds ?? [] }));
    const freeIds = new Set(stations.map((s) => s.id));
    const bundles = db.collections.bundles
      .filter((b) => b.status === "active" && b.playerCount >= players && b.stationIds.length > 0 && b.stationIds.every((id) => freeIds.has(id) || (db.collections.stations.some((s) => s.id === id && s.status === "active" && s.online) && !overlaps(id, startAt, end))))
      .map((b) => ({ id: b.id, name: b.name, stationIds: b.stationIds, playerCount: b.playerCount, allowAccessory: b.allowAccessory }));
    return { stations, bundles, reason: null };
  });

  // ---- availability, quotes ----
  r("POST", `${V}/availability/search`, (c) => {
    const from = new Date(String(c.body.from));
    const duration = Number(c.body.durationMinutes);
    const stations = db.collections.stations.filter((s) => s.status === "active" && (!c.body.stationId || s.id === c.body.stationId) && (!c.body.stationTypeId || s.stationTypeId === c.body.stationTypeId));
    const slots = stations.map((s) => {
      const end = addMin(from, duration);
      const free = s.online && !overlaps(s.id, from, end);
      return {
        stationId: s.id, startAt: iso(from), endAt: iso(end),
        availability: free ? "full" : "unavailable",
        availableMinutes: free ? duration : 0,
        reasons: free ? [] : [s.online ? "STATION_CONFLICT" : "RESOURCE_INACTIVE"],
      };
    });
    return { slots };
  });
  r("POST", `${V}/quotes`, (c) => {
    const input = c.body as unknown as S.QuoteInput;
    const bundle = input.bundleId ? find(db.collections.bundles, input.bundleId) : null;
    if (bundle && input.accessoryIds?.length && !bundle.allowAccessory) throw err(422, "ACCESSORY_NOT_ALLOWED", "This bundle does not allow accessories");
    const station = find(db.collections.stations, bundle ? bundle.stationIds[0] : input.stationId ?? "");
    const maxAcc = Number((db.config.policies.values as { maxAccessoriesPerBooking?: number }).maxAccessoriesPerBooking ?? 1);
    if ((input.accessoryIds?.length ?? 0) > maxAcc) throw err(422, "ACCESSORY_LIMIT", `At most ${maxAcc} accessories per booking`);
    const rule = (db.config.policies.values as { requireGame?: boolean }).requireGame;
    if (input.gameId && input.gameChoice) throw err(400, "INVALID_INPUT", "Choose a game or Other, not both", { gameChoice: ["Choose a game or Other, not both"] });
    if (!input.gameId && input.gameChoice !== "other" && rule !== false) throw err(400, "INVALID_INPUT", "Choose a game", { gameId: ["Choose a game"] });
    const game = input.gameId ? find(db.collections.games, input.gameId) : undefined; // Other (or no game) is priced at the plain station rate
    if (game && !fitsStation(game, station)) throw err(422, "INCOMPATIBLE_GAME", "Game not supported on this station");
    for (const id of input.accessoryIds ?? []) if (!gameAcceptsAccessory(game, id)) throw err(422, "INCOMPATIBLE_ACCESSORY", "This accessory does not work with the selected game");
    if (!bundle && input.players > station.capacity) throw err(400, "INVALID_PLAYER_COUNT", "Too many players");
    const rate = bundle ? bundle.ratePerHourMinor : Number((db.config.pricing.values as { ratePerHourMinor: number }).ratePerHourMinor);
    if (bundle && input.durationMinutes === 30 && bundle.halfHourPriceMinor === null) throw err(422, "HALF_HOUR_NOT_BOOKABLE", "A 30 minute booking is not available for this bundle");
    // U-1: the reserved duration is priced at the configured tariff exactly. A duration the tariff cannot price exactly is refused, never rounded.
    const exact = (minutes: number) => {
      if ((rate * minutes) % 60 !== 0) throw err(400, "INVALID_DURATION", "The tariff has no exact price for this duration", { durationMinutes: ["Choose a duration the tariff prices exactly"] });
      return (rate * minutes) / 60;
    };
    const station_time = exact(input.durationMinutes);
    const lines: S.Quote["lines"] = [{ label: `Station time (${input.durationMinutes} min)`, amount: money(station_time), paidMinutes: input.durationMinutes }];
    // U-6/U-7 mock: reward minutes are applied to the station time line only (the eligible line), at the same tariff.
    const sel = input.rewardSelection === undefined ? 0 : Number(input.rewardSelection);
    let discount = 0;
    if (sel > 0) {
      if (!Number.isInteger(sel) || sel > 60 || sel > input.durationMinutes) throw err(409, "REWARD_BALANCE_CONFLICT", "Not enough reward minutes");
      discount = exact(sel);
      lines[0].paidMinutes = input.durationMinutes - sel;
      lines[0].rewardMinutes = sel;
      lines[0].discount = money(discount);
    }
    for (const aid of [...(input.accessoryIds ?? []), ...(input.accessoryId ? [input.accessoryId] : [])]) lines.push({ label: db.collections.accessories.find((a) => a.id === aid)?.name ?? "Accessory", amount: money(5000) });
    const total = money(lines.reduce((a, l) => a + Number(l.amount.amountMinor), 0) - discount);
    const q = { quoteId: id("q"), expiresAt: iso(addMin(now(), 10)), lines, total, eligibleBenefits: sel > 0 ? [`${sel} reward minutes`] : [], policyVersions: { pricing: String(db.config.pricing.version) } };
    db.quotes.set(q.quoteId, { ...q, input });
    return q;
  });

  // ---- bookings ----
  r("GET", `${V}/bookings`, (c) => {
    let items = db.bookings.slice().sort((a, b) => a.currentStartAt.localeCompare(b.currentStartAt));
    if (c.query.state) items = items.filter((b) => b.state === c.query.state);
    if (c.query.customerId) items = items.filter((b) => b.customerId === c.query.customerId);
    if (c.query.stationId) items = items.filter((b) => b.stationId === c.query.stationId);
    if (c.query.from) items = items.filter((b) => b.currentEndAt >= c.query.from);
    if (c.query.to) items = items.filter((b) => b.currentStartAt <= c.query.to);
    return page(items.map(refreshActions), c);
  });
  r("GET", `${V}/bookings/:id`, (c) => {
    const b = refreshActions(find(db.bookings, c.params.id));
    const q = [...db.quotes.values()].find((x) => x.quoteId === (b as S.Booking & { quoteId?: string }).quoteId) ?? null;
    return {
      booking: b,
      quote: q ? { quoteId: q.quoteId, expiresAt: q.expiresAt, lines: q.lines, total: q.total, eligibleBenefits: q.eligibleBenefits, policyVersions: q.policyVersions } : null,
      allocations: [{ id: `al-${b.id}`, stationId: b.stationId, startAt: b.currentStartAt, endAt: b.currentEndAt, active: ["confirmed", "live", "pending_payment"].includes(b.state) }],
      session: db.sessions.find((s) => s.bookingId === b.id) ?? null,
      payments: db.payments.filter((p) => p.bookingId === b.id),
      shifts: db.shifts.get(b.id) ?? [],
    };
  });
  r("POST", `${V}/bookings`, (c) => {
    const quote = db.quotes.get(reqStr(c, "quoteId"));
    if (!quote) throw err(404, "NOT_FOUND", "Quote not found");
    if (new Date(quote.expiresAt) < now()) throw err(409, "HOLD_EXPIRED", "Quote expired");
    const expected = c.body.expectedQuoteTotal as S.Money | undefined;
    if (!expected || expected.amountMinor !== quote.total.amountMinor) throw err(409, "REWARD_BALANCE_CONFLICT", "The quoted total changed");
    const i = quote.input;
    // A walk-in starts when the desk creates it: a start stamped earlier is replaced by the current time, like the server.
    const start = c.body.walkIn === true && new Date(i.startAt) <= now() ? now() : new Date(i.startAt);
    const end = addMin(start, i.durationMinutes);
    const bundle = i.bundleId ? find(db.collections.bundles, i.bundleId) : null;
    const memberIds = bundle ? bundle.stationIds : [i.stationId ?? ""];
    if (memberIds.some((sid) => overlaps(sid, start, end))) throw err(409, "STATION_CONFLICT", "Station is no longer available");
    const station = find(db.collections.stations, memberIds[0]);
    const cust = find(db.collections.customers, i.customerId);
    const game = i.gameId ? find(db.collections.games, i.gameId) : null;
    const method = c.body.paymentMethod as S.PaymentMethod;
    // Razorpay stays in the code but the venue has it turned off (backend RAZORPAY_ENABLED=false).
    if (method === "razorpay") throw err(422, "PAYMENT_METHOD_DISABLED", "Razorpay is disabled for this venue");
    const razor = false;
    const upi = method === "upi";
    // Staff entered the UTR at the desk: the transfer is already seen, so the booking is confirmed at create.
    const deskUtr = upi && typeof c.body.utr === "string" && c.body.utr.trim() ? c.body.utr.trim().toUpperCase() : null;
    if (deskUtr && db.bookings.some((x) => x.payment?.utr === deskUtr)) throw err(409, "DUPLICATE_UTR", "This UTR is already recorded");
    const b: S.Booking & { quoteId?: string } = {
      id: id("bk"), version: 1, state: upi && !deskUtr ? "pending_payment" : "confirmed", customerId: cust.id, customerName: cust.name,
      stationId: station.id, stationName: station.name, gameId: game?.id ?? null, gameName: game?.name ?? (i.gameChoice === "other" ? "Other" : null), gameChoice: i.gameChoice === "other" ? "other" : null, accessoryId: i.accessoryId ?? i.accessoryIds?.[0] ?? null,
      accessoryNames: [...(i.accessoryIds ?? []), ...(i.accessoryId && !i.accessoryIds?.includes(i.accessoryId) ? [i.accessoryId] : [])].map((aid) => db.collections.accessories.find((a) => a.id === aid)?.name ?? "Accessory"),
      players: i.players, originalStartAt: iso(start), originalEndAt: iso(end), currentStartAt: iso(start), currentEndAt: iso(end),
      durationMinutes: i.durationMinutes, total: quote.total, paymentMethod: method, shiftUid: null, permittedActions: [], quoteId: quote.quoteId,
      payment: { confirmed: !upi || Boolean(deskUtr), status: upi && !deskUtr ? "awaiting_confirmation" : "paid", utr: deskUtr, note: null, method: method === "cash" ? "cash" : method === "upi" ? "upi" : null, claimedUtr: null },
    };
    // Every booking except a walk-in carries a customer code (the customer sees it in their app); starting the session needs it.
    if (c.body.walkIn !== true) { b.requiresCheckinCode = true; MOCK_CHECKIN_CODES.set(b.id, MOCK_CHECKIN_CODE); }
    db.bookings.push(b);
    const paidNow =c.body.amountPaidMinor as string | undefined;
    if (paidNow !== undefined && (method !== "cash" || BigInt(paidNow) < 0n || BigInt(paidNow) > BigInt(quote.total.amountMinor))) throw err(400, "INVALID_INPUT", "Invalid input", { amountPaidMinor: ["Cash only, zero up to the total"] });
    const pay: S.Payment = { id: id("pay"), version: 1, bookingId: b.id, membershipId: null, method, status: upi && !deskUtr ? "pending" : "captured", amount: paidNow ? money(BigInt(paidNow), quote.total.currency) : quote.total, refunded: money(0), createdAt: iso(now()) };
    // Paying nothing now (cash, settled later) records no payment at all.
    if (paidNow !== "0") db.payments.push(pay);
    audit("create", "booking", b.id);
    // A walk-in at the desk never becomes a to-do; an advance UPI booking without a UTR still waits for confirmation.
    if (upi && !deskUtr && c.body.walkIn !== true) {
      db.attention.unshift({
        id: id("att"), version: 1, kind: "payment_confirmation", state: "open", bookingId: b.id, customerName: cust.name, stationName: station.name,
        openedAt: iso(now()), allocationReleased: false, shiftAllowanceRemaining: 0, summary: "UPI payment awaiting confirmation",
      });
    }
    return {
      booking: refreshActions(b),
      hold: razor ? { id: id("hold"), expiresAt: iso(addMin(now(), 10)) } : null,
      paymentOrder: razor ? { id: pay.id, providerOrderId: `order_mock_${pay.id}` } : null,
    };
  });
  const bookingAction = (suffix: string, fn: (c: Ctx, b: S.Booking) => unknown) =>
    r("POST", `${V}/bookings/:id/${suffix}`, (c) => {
      const b = find(db.bookings, c.params.id);
      checkVersion(c, b);
      const res = fn(c, b);
      bump(b);
      audit(suffix, "booking", b.id, typeof c.body.reason === "string" ? c.body.reason : null);
      return res;
    });
  bookingAction("confirm-payment", (c, b) => {
    if ((b.state === "released_attention" || b.state === "expired") && b.paymentMethod === "upi") {
      const utr = typeof c.body.utr === "string" ? c.body.utr.trim().toUpperCase() : "";
      if (!/^[A-Za-z0-9]{6,30}$/.test(utr)) throw err(400, "INVALID_INPUT", "Invalid input", { utr: ["6 to 30 letters or digits"] });
      if (db.bookings.some((x) => x.id !== b.id && x.payment?.utr === utr)) throw err(409, "DUPLICATE_UTR", "This UTR is already recorded");
      b.payment = { confirmed: true, status: "paid", utr, note: null };
      db.attention.push({ id: id("att"), version: 1, kind: "payment_for_released_booking", state: "open", bookingId: b.id, customerName: b.customerName, stationName: b.stationName, openedAt: iso(now()), allocationReleased: true, shiftAllowanceRemaining: 0, summary: "A UPI payment arrived after the booking was released" });
      return { ...bookingResult(b), outcome: "recorded_released" };
    }
    if (b.state !== "pending_payment" || b.paymentMethod !== "upi") throw err(422, "INVALID_TRANSITION", "This booking has no UPI payment to confirm");
    const utr = typeof c.body.utr === "string" ? c.body.utr.trim() : "";
    if (utr && !/^[A-Za-z0-9]{6,30}$/.test(utr)) throw err(400, "INVALID_INPUT", "Invalid input", { utr: ["6 to 30 letters or digits"] });
    const upper = utr.toUpperCase();
    if (upper && db.bookings.some((x) => x.id !== b.id && x.payment?.utr === upper)) throw err(409, "DUPLICATE_UTR", "This UTR is already recorded");
    b.state = "confirmed";
    b.payment = { confirmed: true, status: "paid", utr: upper || null, note: typeof c.body.note === "string" && c.body.note.trim() ? c.body.note.trim() : null };
    for (const p of db.payments) if (p.bookingId === b.id) p.status = "captured";
    for (const a of db.attention) if (a.bookingId === b.id && a.kind === "payment_confirmation" && a.state === "open") { a.state = "resolved"; bump(a); }
    return bookingResult(b);
  });
  bookingAction("check-in", (c, b) => {
    if (b.state === "released_attention") throw err(422, "SHOWUP_EXPIRED", "The arrival grace period has passed");
    if (b.state !== "confirmed") throw err(422, "INVALID_TRANSITION", "Booking cannot be checked in now");
    const expectedCode = MOCK_CHECKIN_CODES.get(b.id);
    if (expectedCode) {
      const given = typeof c.body.code === "string" ? c.body.code : "";
      if (!given) throw err(400, "INVALID_INPUT", "The customer code is wrong", { code: ["the customer code is required"] });
      if (given !== expectedCode) throw err(400, "INVALID_INPUT", "The customer code is wrong", { code: ["does not match the customer code"] });
    }
    const nowAt = now();
    let early: number | null = null;
    let lostMinutes = 0;
    if (nowAt > new Date(b.currentStartAt)) {
      // A late start runs the full purchased minutes from now; it is cut where another booking begins.
      const full = addMin(nowAt, b.durationMinutes);
      const next = db.bookings.filter((x) => x.id !== b.id && x.stationId === b.stationId && ["confirmed", "live", "pending_payment"].includes(x.state) && new Date(x.currentStartAt) > nowAt && new Date(x.currentStartAt) < full).map((x) => new Date(x.currentStartAt).getTime());
      const end = next.length ? new Date(Math.max(Math.min(...next), new Date(b.currentEndAt).getTime())) : full;
      lostMinutes = Math.round((full.getTime() - end.getTime()) / 60_000);
      b.currentStartAt = iso(nowAt); b.currentEndAt = iso(end);
    }
    if (nowAt < new Date(b.currentStartAt)) {
      // An early start moves the booking to [now, now + duration], like the server.
      const end = addMin(nowAt, b.durationMinutes);
      if (overlaps(b.stationId, nowAt, end, b.id)) throw err(409, "STATION_CONFLICT", "The previous session on this station has not ended yet, so this booking cannot start early");
      early = Math.max(1, Math.round((new Date(b.currentStartAt).getTime() - nowAt.getTime()) / 60_000));
      b.currentStartAt = iso(nowAt); b.currentEndAt = iso(end);
    }
    b.state = "live";
    startSession(b, new Date(String(c.body.actualArrivalAt)), early);
    return bookingResult(b, { lostMinutes });
  });
  r("POST", `${V}/bookings/:id/shift-search`, (c) => {
    const b = find(db.bookings, c.params.id);
    const from = new Date(String(c.body.from));
    const to = new Date(String(c.body.to));
    const alternatives = [];
    for (let t = from; t < to; t = addMin(t, 30)) {
      const end = addMin(t, b.durationMinutes);
      if (!overlaps(b.stationId, t, end, b.id)) alternatives.push({ startAt: iso(t), endAt: iso(end), availability: "full", availableMinutes: b.durationMinutes });
    }
    return { originalDurationMinutes: b.durationMinutes, alternatives };
  });
  bookingAction("shift", (c, b) => {
    if (b.shiftUid) throw err(409, "SHIFT_LIMIT", "Shift already used");
    if (!["confirmed", "released_attention"].includes(b.state)) throw err(422, "INVALID_TRANSITION", "Booking cannot be shifted now");
    const start = new Date(reqStr(c, "startAt"));
    const end = addMin(start, b.durationMinutes);
    if (overlaps(b.stationId, start, end, b.id)) throw err(409, "STATION_CONFLICT", "Station is not free at that time");
    const uid = id("shift");
    db.shifts.set(b.id, [...(db.shifts.get(b.id) ?? []), { shiftUid: uid, fromStartAt: b.currentStartAt, toStartAt: iso(start), reason: optReason(c) ?? "No reason given", at: iso(now()) }]);
    b.currentStartAt = iso(start);
    b.currentEndAt = iso(end);
    b.shiftUid = uid;
    b.state = "confirmed";
    return bookingResult(b, { shiftUid: uid });
  });
  bookingAction("adjust-arrival", (c, b) => {
    if (b.state !== "released_attention") throw err(422, "INVALID_TRANSITION", "Only released bookings can be corrected");
    b.state = "live";
    startSession(b, new Date(String(c.body.actualArrivalAt)));
    return bookingResult(b);
  });
  r("POST", `${V}/bookings/:id/cancel-preview`, (c) => {
    const b = find(db.bookings, c.params.id);
    const previewId = id("prev");
    db.previews.set(previewId, b.id);
    return { previewId, refund: b.total, fee: money(0), rewardImpact: null };
  });
  bookingAction("cancel", (c, b) => {
    if (db.previews.get(reqStr(c, "previewId")) !== b.id) throw err(422, "INVALID_TRANSITION", "Preview does not match this booking");
    if (!["confirmed", "pending_payment", "released_attention"].includes(b.state)) throw err(422, "INVALID_TRANSITION", "Booking cannot be cancelled now");
    b.state = "cancelled";
    const pay = db.payments.find((p) => p.bookingId === b.id && p.status === "captured");
    let refund = null;
    if (pay) {
      const rf: S.Refund = { id: id("rf"), version: 1, paymentId: pay.id, status: "requested", amount: pay.amount, reason: optReason(c) ?? "No reason given", createdAt: iso(now()) };
      db.refunds.push(rf);
      refund = { status: rf.status, refunds: [{ id: rf.id, status: rf.status }] };
    }
    return bookingResult(b, { refund });
  });
  bookingAction("no-show", (c, b) => {
    if (!["confirmed", "released_attention"].includes(b.state)) throw err(422, "INVALID_TRANSITION", "Booking cannot be marked no-show now");
    b.state = "no_show";
    return bookingResult(b, { forfeiture: b.total });
  });

  // ---- sessions ----
  r("GET", `${V}/sessions`, (c) => page(db.sessions.filter((s) => !c.query.state || s.state === c.query.state).map((s) => ({ ...s, due: s.state === "live" ? (db.bookings.find((x) => x.id === s.bookingId)?.due ?? null) : null })), c));
  // Booking charges: extensions add to what the booking costs, an early-end credit takes away (signed minor units per booking).
  const charges = new Map<string, bigint>();
  const syncBilled = (b: S.Booking) => { if (b.total) b.billed = money(BigInt(b.total.amountMinor) + (charges.get(b.id) ?? 0n), b.total.currency); };
  const STEP = 30; // an extension is at least 30 minutes, in steps of 30 (like the server)
  /** The mock prices whole half hours only (like a tariff with 30 and 60 minute lines): that is what "allowed" lists. */
  const extensionPlan = (b: S.Booking) => {
    const end = new Date(b.currentEndAt);
    const next = [...db.bookings.filter((x) => x.id !== b.id && x.stationId === b.stationId && ["confirmed", "live", "pending_payment"].includes(x.state) && new Date(x.currentStartAt) >= end).map((x) => new Date(x.currentStartAt)),
      ...db.collections.maintenance.filter((m) => m.status === "active" && m.stationId === b.stationId && new Date(m.startAt) >= end).map((m) => new Date(m.startAt))].sort((x, y) => x.getTime() - y.getTime())[0] ?? null;
    const max = next ? Math.floor((next.getTime() - end.getTime()) / 60_000 / STEP) * STEP : 240;
    const over = now().getTime() - end.getTime();
    const min = over > 0 ? Math.ceil(over / 60_000 / STEP) * STEP : STEP;
    const allowed: number[] = [];
    for (let m = min; m <= Math.min(max, 240); m += STEP) allowed.push(m);
    const origMinutes = Math.max(1, Math.round((new Date(b.originalEndAt).getTime() - new Date(b.originalStartAt).getTime()) / 60_000));
    const priceOf = (m: number) => money((BigInt(b.total?.amountMinor ?? "0") * BigInt(m)) / BigInt(origMinutes), b.total?.currency ?? "INR");
    return { end, next, max: Math.min(max, 240), min, allowed, priceOf };
  };
  const extensionProblem = (p: ReturnType<typeof extensionPlan>, minutes: number) => {
    if (minutes < STEP) return err(400, "INVALID_INPUT", `An extension is at least ${STEP} minutes`, { minutes: ["At least 30"] });
    if (minutes % STEP !== 0) return err(400, "INVALID_INPUT", `Extend in steps of ${STEP} minutes`, { minutes: ["Not a multiple of 30"] });
    if (minutes < p.min) return err(400, "INVALID_INPUT", `The session is already past its end: extend by at least ${p.min} minutes`, { minutes: ["Too small"] });
    if (minutes > p.max) return err(409, "STATION_CONFLICT", "The station is booked right after this session, so it cannot be extended that far");
    if (!p.allowed.includes(minutes)) return err(400, "INVALID_INPUT", `${minutes} minutes cannot be priced`, { minutes: ["Not priced"] });
    return null;
  };
  const liveSessionAndBooking = (id_: string) => {
    const s = find(db.sessions, id_);
    if (s.state !== "live") throw err(422, "INVALID_TRANSITION", "Only a running session can be extended");
    return { s, b: find(db.bookings, s.bookingId) };
  };
  r("POST", `${V}/sessions/:id/extend-preview`, (c) => {
    const { s, b } = liveSessionAndBooking(c.params.id);
    const p = extensionPlan(b);
    const minutes = typeof c.body.minutes === "number" ? c.body.minutes : null;
    const problem = minutes === null ? null : extensionProblem(p, minutes);
    return {
      sessionId: s.id, currentEndAt: iso(p.end), newEndAt: minutes !== null && !problem ? iso(addMin(p.end, minutes)) : null, minutes, stepMinutes: STEP, minMinutes: p.min, maxMinutes: p.max, allowedMinutes: p.allowed,
      freeUntil: p.next ? iso(p.next) : null, price: minutes !== null && !problem ? p.priceOf(minutes) : null, available: minutes !== null && !problem, conflict: problem ? { code: problem.code, message: problem.message } : null,
    };
  });
  r("POST", `${V}/sessions/:id/extend`, (c) => {
    const { s, b } = liveSessionAndBooking(c.params.id);
    checkVersion(c, s);
    const minutes = Number(c.body.minutes);
    const p = extensionPlan(b);
    const problem = extensionProblem(p, minutes);
    if (problem) throw problem;
    const amount = p.priceOf(minutes);
    const newEnd = addMin(p.end, minutes);
    b.currentEndAt = iso(newEnd);
    b.durationMinutes += minutes;
    s.reservedMinutes = b.durationMinutes;
    charges.set(b.id, (charges.get(b.id) ?? 0n) + BigInt(amount.amountMinor));
    syncBilled(b);
    bump(s); bump(b); refreshActions(b);
    audit("extend", "session", s.id);
    return { session: s, booking: b, replayed: false, charge: { id: id("chg"), minutes, amount, newEndAt: iso(newEnd), documentNumber: null } };
  });
  /** The mock's game rates per hour: add-on games add 30.00, own-priced ones 60.00, the rest nothing. */
  const gameRatePerHour = (g: { pricingMode?: string } | null) => (g?.pricingMode === "addon" ? 3000n : g?.pricingMode === "own" ? 6000n : 0n);
  const gameChangePlan = (b: S.Booking, body: Record<string, unknown>) => {
    const other = body.gameChoice === "other";
    if ((typeof body.gameId === "string") === other) throw err(400, "INVALID_INPUT", "Choose a game, or Other", { gameId: ["Choose a game, or Other"] });
    const station = find(db.collections.stations, b.stationId);
    const next = typeof body.gameId === "string" ? find(db.collections.games, body.gameId) : null;
    if (next && !fitsStation(next, station)) throw err(422, "INCOMPATIBLE_GAME", "This game cannot be played on the selected station");
    const cur = b.gameId ? db.collections.games.find((g) => g.id === b.gameId) ?? null : null;
    if (next && next.id === b.gameId) throw err(400, "INVALID_INPUT", "The session is already playing this game", { gameId: ["Already the current game"] });
    if (other && !b.gameId && b.gameChoice === "other") throw err(400, "INVALID_INPUT", "The session is already playing Other", { gameChoice: ["Already the current game"] });
    const remaining = Math.max(0, Math.ceil((new Date(b.currentEndAt).getTime() - now().getTime()) / 60_000));
    const priced = Math.min(Math.ceil(remaining / STEP) * STEP, Math.ceil(b.durationMinutes / STEP) * STEP);
    const from = (gameRatePerHour(cur) * BigInt(priced)) / 60n;
    const to = (gameRatePerHour(next) * BigInt(priced)) / 60n;
    const cur_ = b.total?.currency ?? "INR";
    const ref = (g: { id: string; name: string } | null, isOther: boolean) => (g ? { kind: "game" as const, id: g.id, name: g.name } : isOther ? { kind: "other" as const, id: null, name: typeof body.otherGameName === "string" && body.otherGameName ? body.otherGameName : "Other" } : { kind: "none" as const, id: null, name: null });
    return { next, other, remaining, priced, diff: to - from, cur_, from: money(from, cur_), to: money(to, cur_), fromRef: b.gameId ? ref(cur, false) : ref(null, b.gameChoice === "other"), toRef: ref(next, other) };
  };
  r("POST", `${V}/sessions/:id/change-game-preview`, (c) => {
    const { s, b } = liveSessionAndBooking(c.params.id);
    const p = gameChangePlan(b, c.body);
    return { sessionId: s.id, bookingId: b.id, from: p.fromRef, to: p.toRef, remainingMinutes: p.remaining, pricedMinutes: p.priced, fromPrice: p.from, toPrice: p.to, difference: money(p.diff, p.cur_), documentKind: p.diff > 0n ? "supplementary_invoice" : p.diff < 0n ? "credit_note" : null };
  });
  r("POST", `${V}/sessions/:id/change-game`, (c) => {
    const { s, b } = liveSessionAndBooking(c.params.id);
    checkVersion(c, s);
    const p = gameChangePlan(b, c.body);
    b.gameId = p.next?.id ?? null;
    b.gameName = p.next?.name ?? (p.toRef.name ?? "Other");
    b.gameChoice = p.other ? "other" : null;
    if (p.diff !== 0n) charges.set(b.id, (charges.get(b.id) ?? 0n) + p.diff);
    syncBilled(b);
    bump(s); bump(b); refreshActions(b);
    audit("change_game", "session", s.id);
    return { session: s, booking: b, replayed: false, change: { from: p.fromRef, to: p.toRef }, charge: p.diff === 0n ? null : { id: id("chg"), minutes: p.priced, amount: money(p.diff, p.cur_), documentNumber: null } };
  });
  /** Played and unused minutes, and the credit / refund of each option (floor of the proportional share, like the server). */
  const endPlan = (b: S.Booking, end: Date) => {
    const reserved = b.durationMinutes;
    const unused = Math.max(0, Math.min(reserved, Math.floor((new Date(b.currentEndAt).getTime() - end.getTime()) / 60_000)));
    const billed = BigInt(b.total?.amountMinor ?? "0") + (charges.get(b.id) ?? 0n);
    const credit = unused > 0 && billed > 0n ? (billed * BigInt(unused)) / BigInt(reserved) : 0n;
    const kept = paidFor(b.id) - creditedFor(b.id);
    const over = kept - (billed - credit);
    const refund = over < 0n ? 0n : over > credit ? credit : over;
    return { reserved, unused, played: reserved - unused, billed, credit, kept: kept < 0n ? 0n : kept, refund, cur: b.total?.currency ?? "INR" };
  };
  r("POST", `${V}/sessions/:id/end-preview`, (c) => {
    const s = find(db.sessions, c.params.id);
    if (s.state !== "live") throw err(422, "INVALID_TRANSITION", "Only a running session can be ended");
    const b = find(db.bookings, s.bookingId);
    const end = new Date(reqStr(c, "actualEndAt"));
    const p = endPlan(b, end);
    return {
      sessionId: s.id, actualEndAt: iso(end), reservedMinutes: p.reserved, playedMinutes: p.played, unusedMinutes: p.unused, billed: money(p.billed, p.cur), paid: money(p.kept, p.cur),
      options: [
        { settlement: "keep_full", credit: money(0n, p.cur), refund: money(0n, p.cur), billedAfter: money(p.billed, p.cur) },
        { settlement: "credit_unused", credit: money(p.credit, p.cur), refund: money(0n, p.cur), billedAfter: money(p.billed - p.credit, p.cur) },
        { settlement: "refund_unused", credit: money(p.credit, p.cur), refund: money(p.refund, p.cur), billedAfter: money(p.billed - p.credit, p.cur) },
      ],
    };
  });
  r("POST", `${V}/sessions/:id/complete`, (c) => {
    const s = find(db.sessions, c.params.id);
    checkVersion(c, s);
    if (s.state !== "live") throw err(422, "INVALID_TRANSITION", "Session is already completed");
    const end = new Date(reqStr(c, "actualEndAt"));
    const settlement = typeof c.body.settlement === "string" ? c.body.settlement : "keep_full";
    let settled: Record<string, unknown> | null = null;
    const sb = db.bookings.find((x) => x.id === s.bookingId);
    if (sb && settlement !== "keep_full") {
      if (settlement === "refund_unused" && !session.mfaVerified) throw err(403, "MFA_REQUIRED", "Confirm your authenticator code before refunding");
      const p = endPlan(sb, end);
      if (p.credit > 0n) {
        charges.set(sb.id, (charges.get(sb.id) ?? 0n) - p.credit);
        syncBilled(sb);
        let refunded = 0n;
        const pay = db.payments.find((x) => x.bookingId === sb.id && x.status === "captured");
        if (settlement === "refund_unused" && p.refund > 0n && pay) {
          refunded = p.refund;
          db.refunds.push({ id: id("rf"), version: 1, paymentId: pay.id, status: "processed", amount: money(refunded, p.cur), reason: "Session ended early: unused time refunded", createdAt: iso(now()) });
          pay.refunded = money(BigInt(pay.refunded.amountMinor) + refunded, pay.amount.currency);
          pay.status = BigInt(pay.refunded.amountMinor) === BigInt(pay.amount.amountMinor) ? "refunded" : "partial_refund";
          bump(pay);
        }
        settled = { settlement, unusedMinutes: p.unused, playedMinutes: p.played, credit: money(p.credit, p.cur), refund: money(refunded, p.cur), documentNumber: null };
      }
    }
    s.state = "completed";
    s.endedAt = iso(end);
    s.actualMinutes = Math.max(0, Math.round((end.getTime() - new Date(s.startedAt ?? end).getTime()) / 60_000));
    bump(s);
    const b = db.bookings.find((x) => x.id === s.bookingId);
    if (b) { b.state = "completed"; bump(b); }
    audit("complete", "session", s.id);
    return { session: s, ledgerOutcome: "No overtime charge applied", settlement: settled };
  });

  // ---- attention ----
  r("GET", `${V}/attention`, (c) => page(db.attention.filter((a) => (!c.query.state || a.state === c.query.state) && (!c.query.kind || a.kind === c.query.kind)), c));
  r("POST", `${V}/attention/:id/resolve`, (c) => {
    const a = find(db.attention, c.params.id);
    checkVersion(c, a);
    const action = reqStr(c, "action");
    const reason = optReason(c);
    const b = a.bookingId ? db.bookings.find((x) => x.id === a.bookingId) ?? null : null;
    const payload = (c.body.actionPayload ?? {}) as Record<string, unknown>;
    if (b && action === "correct_check_in") { b.state = "live"; startSession(b, new Date(String(payload.actualArrivalAt ?? iso(now())))); }
    else if (b && action === "shift") {
      const start = new Date(String(payload.startAt));
      const end = addMin(start, b.durationMinutes);
      if (b.shiftUid) throw err(409, "SHIFT_LIMIT", "Shift already used");
      if (overlaps(b.stationId, start, end, b.id)) throw err(409, "STATION_CONFLICT", "Station is not free at that time");
      b.currentStartAt = iso(start); b.currentEndAt = iso(end); b.shiftUid = id("shift"); b.state = "confirmed";
    } else if (b && action === "no_show") b.state = "no_show";
    else if (b && action === "cancel_refund") b.state = "cancelled";
    else if (action === "dismiss") { if (a.kind !== "overrun") throw err(409, "INVALID_TRANSITION", "Only overrun alerts can be dismissed"); }
    else if (action !== "wait") throw err(400, "INVALID_INPUT", "Unknown action", { action: ["Unsupported action"] });
    if (action !== "wait") a.state = "resolved";
    bump(a);
    if (b) bump(b);
    audit(`attention.${action}`, "attention", a.id, reason);
    return { case: a, booking: b ? refreshActions(b) : null };
  });

  // ---- live floor, calendar ----
  r("GET", `${V}/live-floor`, (c) => {
    const at = c.query.at ? new Date(c.query.at) : now();
    const stations = db.collections.stations.filter((s) => s.status === "active").map((s) => {
      const type = db.collections["station-types"].find((t) => t.id === s.stationTypeId);
      const mine = db.bookings.filter((b) => b.stationId === s.id);
      const live = mine.find((b) => b.state === "live") ?? null;
      const held = mine.find((b) => b.state === "pending_payment" && new Date(b.currentStartAt) <= addMin(at, 15)) ?? null;
      const upcoming = mine.filter((b) => b.state === "confirmed" && new Date(b.currentStartAt) > at).sort((a, b) => a.currentStartAt.localeCompare(b.currentStartAt))[0] ?? null;
      const attention = mine.some((b) => b.state === "released_attention");
      const status = !s.online ? "offline" : live ? "live" : held ? "hold" : upcoming && new Date(upcoming.currentStartAt) <= addMin(at, 15) ? "booked" : "available";
      return {
        stationId: s.id, stationName: s.name, stationTypeName: type?.name ?? "", floorStatus: status, attention,
        currentBooking: live ? refreshActions(live) : null, upcomingBooking: upcoming ? refreshActions(upcoming) : null,
        sessionEndsAt: live?.currentEndAt ?? null, sessionStartedAt: (live && db.sessions.find((x) => x.bookingId === live.id)?.startedAt) || null, serverNow: iso(at), billTotal: live?.total ?? null,
      };
    });
    return { at: iso(at), showupGraceMinutes: 10, stations };
  });
  r("GET", `${V}/calendar`, (c) => {
    const from = new Date(c.query.from);
    const to = new Date(c.query.to);
    if (isNaN(+from) || isNaN(+to) || to <= from) throw err(400, "INVALID_INTERVAL", "Invalid range");
    if ((+to - +from) / 86_400_000 > 366) throw err(400, "INVALID_INTERVAL", "Range too large");
    const types = c.query.types ? c.query.types.split(",") : null;
    const stationIds = c.query.stationIds ? c.query.stationIds.split(",") : null;
    const events: S.CalendarEvent[] = [];
    for (const b of db.bookings)
      if (new Date(b.currentStartAt) < to && new Date(b.currentEndAt) > from && (!stationIds || stationIds.includes(b.stationId)))
        events.push({ id: `ev-${b.id}`, type: b.state === "pending_payment" ? "hold" : "booking", start: b.currentStartAt, end: b.currentEndAt, resourceId: b.stationId, status: b.state, entityId: b.id, title: `${b.customerName} on ${b.stationName}` });
    for (const m of db.collections.maintenance)
      if (m.status === "active" && new Date(m.startAt) < to && new Date(m.endAt) > from)
        events.push({ id: `ev-${m.id}`, type: "maintenance", start: m.startAt, end: m.endAt, resourceId: m.stationId, status: "scheduled", entityId: m.id, title: m.name });
    for (const m of db.memberships)
      if (m.endAt && new Date(m.endAt) >= from && new Date(m.endAt) <= to)
        events.push({ id: `ev-exp-${m.id}`, type: "membership_expiry", start: m.endAt, end: m.endAt, resourceId: null, status: m.status, entityId: m.id, title: `${m.planName} expires` });
    return { events: events.filter((e) => !types || types.includes(e.type)) };
  });

  // ---- customers & memberships ----
  r("GET", `${V}/customers/:id/memberships`, (c) => db.memberships.filter((m) => m.customerId === c.params.id).map(withExpiry));
  r("GET", `${V}/customers/:id/rewards`, () => ({ availableMinutes: 60, reservedMinutes: 0, expiringMinutes: 0, progressMinutes: 240, thresholdMinutes: 600 }));
  r("GET", `${V}/customers/:id/ledger`, (c) => page([{ id: "led-1", at: iso(addMin(now(), -1440)), kind: "earned", minutes: 60, bookingId: "bk-3", note: null }], c));
  r("POST", `${V}/customers/:id/memberships`, (c) => {
    const plan = find(db.collections["membership-plans"], reqStr(c, "planVersionId"));
    const start = new Date(reqStr(c, "startAt"));
    const m: S.CustomerMembership = { id: id("cm"), version: 1, customerId: c.params.id, planVersionId: plan.id, planName: plan.name, status: c.body.paymentMethod === "upi" ? "pending_payment" : start > now() ? "upcoming" : "active", startAt: iso(start), endAt: plan.validityDays === null ? null : iso(addMin(start, plan.validityDays * 1440)), includedMinutes: plan.includedMinutes ?? 0, redeemedMinutes: 0, reservedMinutes: 0, autopayConsent: "none", renewalCancelled: false };
    db.memberships.push(m);
    audit("create", "membership", m.id);
    return m;
  });
  const withExpiry = (m: S.CustomerMembership): S.CustomerMembership => ({ ...m, expiresAt: m.endAt, expiringToday: m.status === "active" && m.endAt !== null && m.endAt.slice(0, 10) === iso(now()).slice(0, 10) });
  r("GET", `${V}/memberships`, (c) => {
    const items = db.memberships.map(withExpiry);
    return page(c.query.expiringWithinDays === undefined ? items : items.filter((m) => m.expiringToday), c);
  });
  r("POST", `${V}/memberships/:id/confirm-upi`, (c) => {
    const m = find(db.memberships, c.params.id);
    const raw = (c.body as { utr?: unknown } | undefined)?.utr;
    const utr = typeof raw === "string" ? raw.trim() : "";
    if (utr !== "" && !/^[A-Za-z0-9]{6,30}$/.test(utr)) throw err(422, "INVALID_INPUT", "Enter the UTR: 6 to 30 letters or digits");
    if (utr !== "" && db.memberships.some((o) => o.id !== m.id && (o as { utr?: string }).utr === utr)) throw err(409, "DUPLICATE_UTR", "This UTR is already recorded");
    if (m.status !== "pending_payment") throw err(409, "INVALID_TRANSITION", "This membership is not waiting for a UTR");
    if (utr !== "") (m as { utr?: string }).utr = utr;
    m.status = new Date(m.startAt) > now() ? "upcoming" : "active";
    bump(m);
    audit("confirm-upi", "membership", m.id);
    return m;
  });
  /** ADR-016: like the backend, a membership of a non-renewable plan cannot be renewed or given autopay consent. */
  const planRenewable = (m: S.CustomerMembership) => db.collections["membership-plans"].find((p) => p.id === m.planVersionId)?.renewable !== false;
  const refuseNonRenewable = (m: S.CustomerMembership) => {
    if (!planRenewable(m)) throw err(422, "INVALID_TRANSITION", "This plan is not renewable");
  };
  r("GET", `${V}/memberships/:id`, (c) => {
    const m = withExpiry(find(db.memberships, c.params.id));
    return { ...m, planRenewable: planRenewable(m) };
  });
  const mAction = (suffix: string, fn: (m: S.CustomerMembership, c: Ctx) => void) =>
    r("POST", `${V}/memberships/:id/${suffix}`, (c) => {
      const m = find(db.memberships, c.params.id);
      checkVersion(c, m);
      fn(m, c);
      bump(m);
      audit(suffix, "membership", m.id);
      return m;
    });
  mAction("renew", (m) => { refuseNonRenewable(m); m.endAt = iso(addMin(new Date(m.endAt ?? now()), 30 * 1440)); m.renewalCancelled = false; });
  mAction("cancel-renewal", (m) => { m.renewalCancelled = true; });
  mAction("consent", (m, c) => {
    if (typeof c.body.providerMandateId !== "string" || c.body.providerMandateId.trim() === "") throw err(400, "INVALID_INPUT", "Invalid input", { providerMandateId: ["Mandate id is required"] });
    if (c.body.granted === true) refuseNonRenewable(m);
    if (c.body.granted === true && typeof c.body.acknowledgedPriceMinor === "string" && m.renewalPrice && c.body.acknowledgedPriceMinor !== m.renewalPrice.amountMinor) throw err(400, "INVALID_INPUT", "The renewal price changed", { acknowledgedPriceMinor: ["price_changed"] });
    m.autopayConsent = c.body.granted === true ? "granted" : "revoked";
    if (m.renewalPrice) m.consentedRenewalPrice = m.autopayConsent === "granted" ? m.renewalPrice : undefined;
  });
  r("POST", `${V}/membership-plans/:id/preview`, (c) => {
    const plan = find(db.collections["membership-plans"], c.params.id);
    const ctx = (c.body.bookingContext ?? {}) as Record<string, unknown>;
    const label = (rid: string) => [...db.collections["station-types"], ...db.collections.stations, ...db.collections.games, ...db.collections.accessories].find((x) => x.id === rid)?.name ?? rid;
    return previewPlan(plan, ctx, label);
  });

  // ---- payments, refunds ----
  r("GET", `${V}/payments`, (c) => page(db.payments.filter((p) => (!c.query.status || p.status === c.query.status) && (!c.query.method || p.method === c.query.method)), c));
  r("POST", `${V}/payments/orders`, (c) => {
    const bookingId = typeof c.body.bookingId === "string" ? c.body.bookingId : null;
    const membershipId = typeof c.body.membershipId === "string" ? c.body.membershipId : null;
    if (!bookingId && !membershipId) throw err(400, "INVALID_INPUT", "bookingId or membershipId is required");
    const total = (bookingId ? find(db.bookings, bookingId).total : null) ?? money(0);
    const p: S.Payment = { id: id("pay"), version: 1, bookingId, membershipId, method: "razorpay", status: "created", amount: total, refunded: money(0), createdAt: iso(now()) };
    db.payments.push(p);
    return { payment: p, providerOrderId: `order_mock_${p.id}` };
  });
  r("POST", `${V}/payments/:id/verify`, (c) => {
    const p = find(db.payments, c.params.id);
    if (p.status === "captured") return p;
    if (!["created", "pending"].includes(p.status)) throw err(409, "PAYMENT_STATE_CONFLICT", "Payment cannot be verified in this state");
    if (c.body.signature !== "valid-signature") { p.status = "failed"; bump(p); throw err(422, "INVALID_TRANSITION", "Signature verification failed"); }
    p.status = "captured";
    const b = db.bookings.find((x) => x.id === p.bookingId);
    if (b && b.state === "pending_payment") b.state = "confirmed";
    bump(p);
    audit("verify", "payment", p.id);
    return p;
  });
  r("POST", `${V}/payments/:id/refunds`, (c) => {
    const p = find(db.payments, c.params.id);
    checkVersion(c, p);
    const amt = BigInt(reqStr(c, "amountMinor"));
    if (!["captured", "partial_refund"].includes(p.status) || amt + BigInt(p.refunded.amountMinor) > BigInt(p.amount.amountMinor) || amt <= 0n)
      throw err(422, "REFUND_LIMIT", "Refund exceeds the amount paid");
    if (!session.mfaVerified) throw err(403, "MFA_REQUIRED", "Confirm your authenticator code before refunding");
    const rf: S.Refund = { id: id("rf"), version: 1, paymentId: p.id, status: "requested", amount: money(amt, p.amount.currency), reason: optReason(c) ?? "No reason given", createdAt: iso(now()) };
    db.refunds.push(rf);
    p.refunded = money(BigInt(p.refunded.amountMinor) + amt, p.amount.currency);
    p.status = BigInt(p.refunded.amountMinor) === BigInt(p.amount.amountMinor) ? "refunded" : "partial_refund";
    bump(p);
    audit("refund", "payment", p.id, rf.reason);
    return rf;
  });
  r("POST", `${V}/admins/:userId/password-reset`, (c) => {
    if (!session.mfaVerified) throw err(403, "MFA_REQUIRED", "Confirm your authenticator code before resetting a password");
    const reason = optReason(c);
    if (c.params.userId === session.user.id) throw err(422, "INVALID_TRANSITION", "Use the account settings to change your own password");
    if (c.params.userId !== MOCK_OTHER_ADMIN_ID) throw err(404, "NOT_FOUND", "No administrator with that id has access to this venue");
    audit("password-reset", "admin", c.params.userId, reason);
    const temporaryPassword = ["Temp", "Pass", "4821", "xK"].join("-");
    const expiresAt = new Date(now().getTime() + 24 * 3_600_000);
    tempIssued = { password: temporaryPassword, expiresAt };
    return { userId: c.params.userId, temporaryPassword, sessionsRevoked: 2, expiresAt: iso(expiresAt) };
  });
  r("GET", `${V}/refunds`, (c) => page(db.refunds.filter((x) => !c.query.status || x.status === c.query.status), c));

  // ---- daily closing, reports, exports ----
  const cashFor = (date: string, method: S.PaymentMethod) =>
    db.payments.filter((p) => p.method === method && p.status !== "failed" && p.createdAt.startsWith(date)).reduce((a, p) => a + BigInt(p.amount.amountMinor) - BigInt(p.refunded.amountMinor), 0n);
  r("GET", `${V}/daily-closing/:date/preview`, (c) => ({
    date: c.params.date, expectedCash: money(cashFor(c.params.date, "cash")), onlineCaptured: money(cashFor(c.params.date, "upi") + cashFor(c.params.date, "razorpay")),
    unresolvedCases: db.attention.filter((a) => a.state === "open").length, liveSessions: db.sessions.filter((s) => s.state === "live").length,
    closed: db.closings.has(c.params.date), version: 1,
  }));
  r("POST", `${V}/daily-closing/:date`, (c) => {
    if (db.closings.has(c.params.date)) throw err(409, "VERSION_CONFLICT", "This day is already closed");
    const actual = c.body.actualCash as S.Money | undefined;
    if (!actual || !/^-?\d+$/.test(actual.amountMinor)) throw err(400, "INVALID_INPUT", "Invalid input", { actualCash: ["Enter the counted cash"] });
    const expected = cashFor(c.params.date, "cash");
    const diff = BigInt(actual.amountMinor) - expected;
    db.closings.set(c.params.date, actual);
    audit("close", "daily-closing", c.params.date, typeof c.body.reason === "string" ? c.body.reason : null);
    return { date: c.params.date, expectedCash: money(expected), actualCash: actual, difference: money(diff), version: 2 };
  });
  r("GET", `${V}/reports`, (c) => {
    const from = c.query.from, to = c.query.to;
    if (!from || !to || to < from) throw err(400, "INVALID_INTERVAL", "Invalid range");
    const series: Array<Record<string, string | number>> = [];
    let total = 0n;
    for (let d = new Date(`${from}T00:00:00Z`); iso(d).slice(0, 10) <= to && series.length < 366; d = addMin(d, 1440)) {
      const day = iso(d).slice(0, 10);
      const rev = db.payments.filter((p) => p.status !== "failed" && p.createdAt.startsWith(day)).reduce((a, p) => a + BigInt(p.amount.amountMinor), 0n);
      const count = db.bookings.filter((b) => b.currentStartAt.startsWith(day)).length;
      total += rev;
      series.push({ date: day, revenueMinor: Number(rev), bookings: count });
    }
    return { type: c.query.type ?? "revenue", from, to, summary: { totalRevenue: money(total), bookings: db.bookings.length }, series };
  });
  r("POST", `${V}/exports`, (c) => {
    const j = { id: id("exp"), type: reqStr(c, "type"), format: c.body.format === "xlsx" ? ("xlsx" as const) : ("csv" as const), status: "queued" as const, rowCount: null, expiresAt: null, polls: 0 };
    db.exports.set(j.id, j);
    audit("export", "export", j.id);
    return j;
  });
  r("GET", `${V}/exports/:id`, (c) => {
    const j = db.exports.get(c.params.id);
    if (!j) throw err(404, "NOT_FOUND", "Not found");
    j.polls += 1;
    if (j.polls >= 2) { j.status = "succeeded"; j.rowCount = 2; j.expiresAt = iso(addMin(now(), 15)); }
    return j;
  });
  r("GET", `${V}/exports/:id/download`, (c) => {
    const j = db.exports.get(c.params.id);
    if (!j) throw err(404, "NOT_FOUND", "Not found");
    if (j.status !== "succeeded") throw err(409, "INVALID_TRANSITION", `Export is ${j.status}; it can be downloaded once it has succeeded`);
    const csv = "id,type\n1,mock\n";
    return { filename: `${j.type}-${j.id}.${j.format}`, contentType: "text/csv; charset=utf-8", sizeBytes: csv.length, contentBase64: btoa(csv) };
  });

  // ---- invoices, receipts, dues, invoice settings, report runs, autopay ----
  let invoiceSettings: S.InvoiceSettings = { version: 1, taxRateBps: null, taxRegistrationNumber: null, yearStartMonth: 4, taxInclusive: true, taxPlaceOfSupply: null, taxHsnSac: null, taxHsnSacMembership: null, taxWarnings: [] };
  /** Same rule as the backend: a rate with a missing GSTIN, place of supply or HSN or SAC code is saved with a warning. */
  const taxWarningsOf = (s: Omit<S.InvoiceSettings, "taxWarnings">): string[] =>
    s.taxRateBps === null ? [] : [...(s.taxRegistrationNumber ? [] : ["GSTIN is not set"]), ...(s.taxPlaceOfSupply ? [] : ["Place of supply is not set"]), ...(s.taxHsnSac ? [] : ["HSN or SAC code is not set"])];
  const docNo = (prefix: string, n: number) => `${prefix}-2025-${String(n).padStart(6, "0")}`;
  const paidFor = (bookingId: string) => db.payments.filter((p) => p.bookingId === bookingId && p.status !== "failed" && p.status !== "created" && p.status !== "pending" && p.status !== "voided").reduce((a, p) => a + BigInt(p.amount.amountMinor), 0n);
  const creditedFor = (bookingId: string) => db.refunds.filter((rf) => rf.status !== "failed" && db.payments.find((p) => p.id === rf.paymentId)?.bookingId === bookingId).reduce((a, rf) => a + BigInt(rf.amount.amountMinor), 0n);
  const billable = () => db.bookings.filter((b) => b.total && ["live", "completed", "confirmed", "no_show"].includes(b.state));
  const makeDoc = (kind: S.InvoiceSummary["kind"], n: number, o: { bookingId: string | null; paymentId?: string | null; refundId?: string | null; amount: S.Money; customerId: string; customerName: string; line: string; issuedAt: string; corrects?: string | null }): S.InvoiceDocument => {
    const number = docNo(kind === "invoice" ? "INV" : kind === "receipt" ? "RCT" : "CN", n);
    return {
      id: `doc-${kind}-${n}`, number, kind, amount: o.amount, issuedAt: o.issuedAt, customerId: o.customerId, bookingId: o.bookingId, membershipId: null, paymentId: o.paymentId ?? null, refundId: o.refundId ?? null, correctsInvoiceId: o.corrects ?? null,
      customer: { id: o.customerId, displayName: o.customerName }, lines: [{ lineNo: 1, description: o.line, amount: o.amount }], total: o.amount, tax: null, taxInclusive: true, reason: null, reference: o.bookingId, relatedInvoiceNumber: null,
      printable: { contentType: "text/plain", text: `${number}\n${o.customerName}\n${o.line}\nTotal ${o.amount.amountMinor} ${o.amount.currency} (minor units)` },
      venue: { name: "BookMyZone Demo Venue", taxRegistrationNumber: invoiceSettings.taxRegistrationNumber },
    };
  };
  const allDocs = (): S.InvoiceDocument[] => {
    const out: S.InvoiceDocument[] = [];
    billable().forEach((b, i) => out.push(makeDoc("invoice", i + 1, { bookingId: b.id, amount: b.total!, customerId: b.customerId, customerName: b.customerName, line: `${b.stationName} for ${b.durationMinutes} minutes`, issuedAt: b.originalStartAt })));
    db.payments.filter((p) => p.status !== "failed" && p.status !== "created" && p.status !== "pending").forEach((p, i) => {
      const b = db.bookings.find((x) => x.id === p.bookingId);
      out.push(makeDoc("receipt", i + 1, { bookingId: p.bookingId, paymentId: p.id, amount: p.amount, customerId: b?.customerId ?? "c-1", customerName: b?.customerName ?? "Customer", line: `Payment by ${p.method}`, issuedAt: p.createdAt }));
    });
    db.refunds.forEach((rf, i) => {
      const p = db.payments.find((x) => x.id === rf.paymentId);
      const b = db.bookings.find((x) => x.id === p?.bookingId);
      const inv = out.find((d) => d.kind === "invoice" && d.bookingId === b?.id);
      out.push(makeDoc("credit_note", i + 1, { bookingId: b?.id ?? null, refundId: rf.id, amount: rf.amount, customerId: b?.customerId ?? "c-1", customerName: b?.customerName ?? "Customer", line: "Refund", issuedAt: rf.createdAt, corrects: inv?.id ?? null }));
    });
    return out.sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  };
  const summaryOf = (d: S.InvoiceDocument): S.InvoiceSummary => ({ id: d.id, number: d.number, kind: d.kind, amount: d.amount, issuedAt: d.issuedAt, customerId: d.customerId, bookingId: d.bookingId, membershipId: d.membershipId, paymentId: d.paymentId, refundId: d.refundId, correctsInvoiceId: d.correctsInvoiceId });
  const balanceOf = (b: S.Booking): S.BookingInvoice["balance"] => {
    const billed = BigInt(b.total?.amountMinor ?? "0") + (charges.get(b.id) ?? 0n), paid = paidFor(b.id), credited = creditedFor(b.id);
    const due = billed - paid + credited;
    const cur = b.total?.currency ?? "INR";
    return { billed: money(billed, cur), paid: money(paid, cur), credited: money(credited, cur), due: money(due > 0n ? due : 0n, cur) };
  };
  r("GET", `${V}/invoices`, (c) => {
    const from = c.query.from, to = c.query.to;
    return page(allDocs().filter((d) => (!c.query.kind || d.kind === c.query.kind) && (!c.query.customerId || d.customerId === c.query.customerId) && (!c.query.bookingId || d.bookingId === c.query.bookingId) && (!c.query.number || d.number === c.query.number) && (!from || d.issuedAt.slice(0, 10) >= from) && (!to || d.issuedAt.slice(0, 10) <= to)).map(summaryOf), c);
  });
  r("GET", `${V}/invoices/:id`, (c) => withPayments(find(allDocs(), c.params.id)));
  r("GET", `${V}/payments/:id/receipt`, (c) => {
    const d = allDocs().find((x) => x.kind === "receipt" && x.paymentId === c.params.id);
    if (!d) throw err(404, "NOT_FOUND", "No receipt exists for this payment");
    return d;
  });
  /** Why and when a payment was marked unpaid. The payment itself stays in the list, like on the server. */
  const voids = new Map<string, { at: string; reason: string | null }>();
  const paymentsOf = (b: S.Booking, receipts: S.InvoiceDocument[]): S.BookingPayment[] =>
    db.payments
      .filter((p) => p.bookingId === b.id && ["captured", "partial_refund", "refunded", "voided"].includes(p.status))
      .map((p) => {
        const rc = receipts.find((d) => d.paymentId === p.id);
        const v = voids.get(p.id);
        return {
          id: p.id, method: p.method, state: p.status === "voided" ? "voided" : "captured", amount: p.amount, utr: p.utr ?? null, note: p.note ?? null, capturedAt: p.capturedAt ?? p.createdAt,
          voidedAt: v?.at ?? null, voidReason: v?.reason ?? null, version: p.version, receiptId: rc?.id ?? null, receiptNumber: rc?.number ?? null,
          voidable: p.status === "captured" && p.method !== "razorpay",
        };
      });
  /** Invoices show how they were paid, composed when read; receipts and credit notes do not. */
  const withPayments = (d: S.InvoiceDocument): S.InvoiceDocument => {
    const b = d.kind === "invoice" && d.bookingId ? db.bookings.find((x) => x.id === d.bookingId) : undefined;
    if (!b) return { ...d, payments: null, paid: null, balanceDue: null, paymentsAsOf: null };
    const bal = balanceOf(b);
    return { ...d, payments: paymentsOf(b, allDocs().filter((x) => x.bookingId === b.id && x.kind === "receipt")), paid: bal.paid, balanceDue: bal.due, paymentsAsOf: iso(now()) };
  };
  r("GET", `${V}/bookings/:id/invoice`, (c) => {
    const b = find(db.bookings, c.params.id);
    const docs = allDocs().filter((d) => d.bookingId === b.id);
    const receipts = docs.filter((d) => d.kind === "receipt");
    const payments = paymentsOf(b, receipts);
    return { bookingId: b.id, invoice: docs.filter((d) => d.kind === "invoice").map(withPayments)[0] ?? null, receipts, creditNotes: docs.filter((d) => d.kind === "credit_note"), payments, balance: balanceOf(b) };
  });
  r("POST", `${V}/payments/:id/void`, (c) => {
    const p = find(db.payments, c.params.id);
    const reason = optReason(c);
    const b = db.bookings.find((x) => x.id === p.bookingId);
    const result = () => ({ replayed: false, payment: { id: p.id, state: p.status, voidedAt: voids.get(p.id)?.at ?? null, voidReason: voids.get(p.id)?.reason ?? null }, balance: { due: balanceOf(b!).due } });
    if (p.status === "voided") return { ...result(), replayed: true };
    if (!b || p.method === "razorpay") throw err(409, "PAYMENT_STATE_CONFLICT", "A gateway payment cannot be marked unpaid; refund it instead");
    if (p.status !== "captured") throw err(409, "PAYMENT_STATE_CONFLICT", "This payment was already refunded and cannot be marked unpaid");
    p.status = "voided";
    voids.set(p.id, { at: iso(now()), reason });
    bump(p);
    audit("void", "payment", p.id, reason);
    return result();
  });
  /** Customers who reached checkout. Each holds a slot for seven minutes from the moment the mock started. */
  const checkoutHolds = [{ id: "q-1", customerId: "c-2", stationId: "st-2", startsInMin: 180 }];
  const bootedAt = now().getTime();
  r("GET", `${V}/holds`, (c) => {
    const nowMs = now().getTime();
    const checkout: S.HoldItem[] = c.query.kind === "booking" ? [] : checkoutHolds.map((h) => {
      const cust = db.collections.customers.find((x) => x.id === h.customerId)!;
      const st = db.collections.stations.find((x) => x.id === h.stationId)!;
      const startAt = new Date(bootedAt + h.startsInMin * 60_000);
      return { id: h.id, kind: "checkout" as const, bookingId: null, bookingReference: null, state: "active", expiresAt: iso(new Date(bootedAt + 7 * 60_000)), version: 1, quoteId: h.id, customerId: cust.id, customerName: cust.name, stationId: st.id, stationLabel: st.name, bundleName: null, startAt: iso(startAt), endAt: iso(new Date(startAt.getTime() + 3_600_000)), total: money(15000) };
    }).filter((h) => new Date(h.expiresAt).getTime() > nowMs);
    const held: S.HoldItem[] = c.query.kind === "checkout" ? [] : db.bookings.filter((b) => b.state === "pending_payment").map((b) => ({ id: `hold-${b.id}`, kind: "booking" as const, bookingId: b.id, bookingReference: b.id.toUpperCase(), state: "active", expiresAt: b.currentStartAt, version: 1 }));
    return { items: [...checkout, ...held], nextCursor: null, serverNow: iso(now()) };
  });
  const duesOf = (customerId: string | undefined, c: Ctx): S.Dues => {
    const items = billable().filter((b) => ["live", "completed"].includes(b.state) && (!customerId || b.customerId === customerId)).map((b) => ({ b, bal: balanceOf(b) })).filter((x) => BigInt(x.bal.due.amountMinor) > 0n);
    const pg = page(items.map(({ b, bal }) => ({ bookingId: b.id, bookingReference: b.id.toUpperCase(), customerId: b.customerId, customerName: b.customerName, scheduledStartAt: b.originalStartAt, state: b.state, ...bal, paymentStatus: BigInt(bal.paid.amountMinor) > 0n ? ("partially_paid" as const) : ("unpaid" as const) })), c);
    return { count: items.length, totalDue: money(items.reduce((a, x) => a + BigInt(x.bal.due.amountMinor), 0n)), items: pg.items, nextCursor: pg.nextCursor };
  };
  r("POST", `${V}/customers/:id/dues/collect`, (c) => {
    const cid = c.params.id;
    const amount = BigInt(reqStr(c, "amountMinor"));
    const open = billable().filter((b) => ["live", "completed"].includes(b.state) && b.customerId === cid).map((b) => ({ b, bal: balanceOf(b) })).filter((x) => BigInt(x.bal.due.amountMinor) > 0n).sort((a, z) => a.b.originalStartAt.localeCompare(z.b.originalStartAt));
    const total = open.reduce((a, x) => a + BigInt(x.bal.due.amountMinor), 0n);
    if (amount <= 0n) throw err(400, "INVALID_INPUT", "Invalid input", { amountMinor: ["Enter an amount greater than zero"] });
    if (amount > total) throw err(400, "INVALID_INPUT", "Invalid input", { amountMinor: ["More than the customer owes"] });
    let left = amount;
    const allocations: S.DuesCollection["allocations"] = [];
    for (const { b, bal } of open) {
      if (left <= 0n) break;
      const due = BigInt(bal.due.amountMinor);
      const take = due < left ? due : left;
      const pay: S.Payment = { id: id("pay"), version: 1, bookingId: b.id, membershipId: null, method: "cash", status: "captured", amount: money(take, bal.due.currency), refunded: money(0), createdAt: iso(now()) };
      db.payments.push(pay);
      left -= take;
      allocations.push({ bookingId: b.id, bookingReference: b.id.toUpperCase(), paymentId: pay.id, amount: pay.amount, dueAfter: money(due - take, bal.due.currency) });
      audit("collect-dues", "payment", pay.id);
    }
    return { customerId: cid, collected: money(amount), remainingDue: money(total - amount), allocations };
  });
  r("POST", `${V}/bookings/:id/payments/cash`, (c) => {
    const b = billable().find((x) => x.id === c.params.id);
    if (!b) throw err(404, "NOT_FOUND", "Booking not found");
    const bal = balanceOf(b);
    const due = BigInt(bal.due.amountMinor);
    if (due <= 0n) throw err(409, "PAYMENT_STATE_CONFLICT", "Nothing is outstanding on this booking");
    const amount = c.body.amountMinor === undefined ? due : BigInt(reqStr(c, "amountMinor"));
    if (amount <= 0n || amount > due) throw err(400, "INVALID_INPUT", "Invalid input", { amountMinor: ["Must be between 1 and the outstanding balance"] });
    const pay: S.Payment = { id: id("pay"), version: 1, bookingId: b.id, membershipId: null, method: c.body.method === "upi" ? "upi" : "cash", status: "captured", amount: money(amount, bal.due.currency), refunded: money(0), createdAt: iso(now()) };
    db.payments.push(pay);
    audit("collect-dues", "payment", pay.id);
    return { receiptNumber: null, balance: { due: money(due - amount, bal.due.currency) } };
  });
  r("GET", `${V}/dues`, (c) => duesOf(c.query.customerId, c));
  r("GET", `${V}/customers/:id/dues`, (c) => duesOf(c.params.id, c));
  r("GET", `${V}/invoice-settings`, () => invoiceSettings);
  r("PATCH", `${V}/invoice-settings`, (c) => {
    checkVersion(c, invoiceSettings);
    const fe: Record<string, string[]> = {};
    const rate = c.body.taxRateBps;
    if (rate !== undefined && rate !== null && (!Number.isInteger(rate) || (rate as number) < 0 || (rate as number) > 10000)) fe.taxRateBps = ["Must be 0 to 10000"];
    const ys = c.body.yearStartMonth;
    if (ys !== undefined && (!Number.isInteger(ys) || (ys as number) < 1 || (ys as number) > 12)) fe.yearStartMonth = ["Must be 1 to 12"];
    if (c.body.taxInclusive === false) fe.taxInclusive = ["exclusive_unsupported"];
    if (Object.keys(fe).length) throw err(400, "INVALID_INPUT", "Invalid input", fe);
    const next = {
      version: invoiceSettings.version + 1,
      taxRateBps: rate === undefined ? invoiceSettings.taxRateBps : (rate as number | null),
      taxRegistrationNumber: c.body.taxRegistrationNumber === undefined ? invoiceSettings.taxRegistrationNumber : (c.body.taxRegistrationNumber as string | null),
      yearStartMonth: ys === undefined ? invoiceSettings.yearStartMonth : (ys as number),
      taxInclusive: true,
      taxPlaceOfSupply: c.body.taxPlaceOfSupply === undefined ? invoiceSettings.taxPlaceOfSupply : (c.body.taxPlaceOfSupply as string | null),
      taxHsnSac: c.body.taxHsnSac === undefined ? invoiceSettings.taxHsnSac : (c.body.taxHsnSac as string | null),
      taxHsnSacMembership: c.body.taxHsnSacMembership === undefined ? invoiceSettings.taxHsnSacMembership : (c.body.taxHsnSacMembership as string | null),
    };
    invoiceSettings = { ...next, taxWarnings: taxWarningsOf(next) };
    audit("update", "invoice-settings", "settings");
    return invoiceSettings;
  });
  const reportRuns = (): S.ReportRunDetail[] => [0, 1, 2].map((i) => {
    const day = iso(addMin(now(), -1440 * (i + 1))).slice(0, 10);
    return { id: `rr-${i + 1}`, reportType: "daily_summary", businessDate: day, revision: 1, latestRevision: 1, status: i === 2 ? ("failed" as const) : ("succeeded" as const), rowCount: i === 2 ? null : 4, checksum: i === 2 ? null : `sha${i}c0ffee`, createdAt: iso(addMin(now(), -1440 * i - 30)), content: i === 2 ? null : { bookings: db.bookings.length, payments: db.payments.length } };
  });
  r("GET", `${V}/report-runs`, (c) => page(reportRuns().filter((x) => (!c.query.from || x.businessDate >= c.query.from) && (!c.query.to || x.businessDate <= c.query.to)).map((x) => ({ id: x.id, reportType: x.reportType, businessDate: x.businessDate, revision: x.revision, status: x.status, rowCount: x.rowCount, checksum: x.checksum, createdAt: x.createdAt })), c));
  r("GET", `${V}/report-runs/:id`, (c) => find(reportRuns(), c.params.id));
  r("GET", `${V}/memberships/:id/autopay`, (c) => {
    const m = find(db.memberships, c.params.id);
    const active = m.autopayConsent === "granted";
    return {
      membershipId: m.id,
      autopayActive: active,
      consent: active ? { id: `consent-${m.id}`, revokedAt: null } : null,
      items: active ? [{ id: `ac-${m.id}`, state: "skipped" as const, amount: money(99_900), attempts: 0, periodStart: m.endAt ?? iso(now()), failureReason: "Autopay does not charge yet", paymentId: null, newMembershipId: null, createdAt: iso(now()) }] : [],
    };
  });

  // ---- audit, ops, config ----
  r("GET", `${V}/audit`, (c) => page(db.audit.filter((a) => (!c.query.entityType || a.entityType === c.query.entityType) && (!c.query.actor || a.actor === c.query.actor) && (!c.query.action || a.action === c.query.action)), c));
  r("GET", `${V}/jobs/status`, () => ({ jobs: [{ name: "hold-expiry", state: "succeeded", lastRunAt: iso(addMin(now(), -1)) }, { name: "attention-scan", state: "running", lastRunAt: iso(now()) }] }));
  r("GET", `${V}/backups/status`, () => ({ lastBackupAt: iso(addMin(now(), -600)), state: "ok" }));
  for (const kind of ["policies", "pricing", "schedule"] as const) {
    const history: S.ConfigDoc[] = [structuredClone(db.config[kind])];
    r("GET", `${V}/${kind}`, () => db.config[kind]);
    r("GET", `${V}/${kind}/versions`, () => [...history].reverse());
    r("POST", `${V}/${kind}/preview`, (c) => {
      const values = (c.body.values ?? {}) as Record<string, unknown>;
      const errors = Object.entries(values).filter(([, v]) => typeof v === "number" && v < 0).map(([k]) => ({ path: k, message: "Must not be negative" }));
      if (typeof c.body.effectiveAt === "string" && new Date(c.body.effectiveAt).getTime() < now().getTime() - 5 * 60_000) errors.push({ path: "effectiveAt", message: "must not be in the past" });
      return { affectedBookingIds: errors.length ? [] : db.bookings.filter((b) => b.state === "confirmed").map((b) => b.id), validationErrors: errors };
    });
    r("POST", `${V}/${kind}/versions`, (c) => {
      const cur = db.config[kind];
      if (c.body.expectedVersion !== cur.version) throw err(409, "VERSION_CONFLICT", "Configuration changed since you loaded it");
      const values = (c.body.values ?? {}) as Record<string, unknown>;
      if (Object.values(values).some((v) => typeof v === "number" && v < 0)) throw err(400, "INVALID_CONFIG", "Invalid configuration");
      if (typeof c.body.effectiveAt === "string" && new Date(c.body.effectiveAt).getTime() < now().getTime() - 5 * 60_000) throw err(400, "INVALID_CONFIG", "Configuration is invalid");
      const hasConflicts = db.bookings.some((b) => b.state === "confirmed") && kind === "schedule" && !c.body.resolution;
      if (hasConflicts) throw err(409, "CONFIG_BOOKING_CONFLICT", "Existing bookings are affected. Provide a resolution.");
      db.config[kind] = { kind, version: cur.version + 1, publishedAt: iso(now()), values };
      history.push(structuredClone(db.config[kind]));
      audit("publish", kind, String(cur.version + 1));
      return db.config[kind];
    });
  }

  const NO_KEY = /\/(availability\/search|stations\/free-search|quotes|shift-search|cancel-preview|extend-preview|change-game-preview|end-preview|preview|password-reset)$/;

  let latencyMs = opts.latencyMs ?? 0;
  // Browser test hook (dev/test only: this module is never part of a production bundle).
  if (typeof window !== "undefined") {
    (window as unknown as { __bmzMock?: unknown }).__bmzMock = {
      expireSession: () => setAuth("none"),
      setLatency: (ms: number) => { latencyMs = ms; },
    };
  }

  return {
    async request(req) {
      if (latencyMs) await new Promise((res) => setTimeout(res, latencyMs));
      const url = req.path;
      if (url.startsWith("/api/v1/") && authState !== "ok") throw err(401, "AUTH_REQUIRED", "Your session has expired. Sign in again.");
      const route = routes.find((x) => x.method === req.method && x.re.test(url));
      if (!route) throw err(404, "NOT_FOUND", `No mock route for ${req.method} ${url}`);
      const m = route.re.exec(url)!;
      const params: Record<string, string> = {};
      route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      const query: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined && v !== "") query[k] = String(v);
      const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
      const isAuth = url.startsWith("/api/auth");
      if (!isAuth && authState !== "ok") throw err(401, authState === "mfa" ? "MFA_REQUIRED" : "AUTH_REQUIRED", "Not signed in");
      if (!isAuth && session.mustChangePassword) throw err(403, "PASSWORD_CHANGE_REQUIRED", "Change the temporary password before using the admin");
      if (!isAuth && params.venueId && params.venueId !== "v-1") throw err(404, "NOT_FOUND", "Not found");

      const mutating = req.method !== "GET" && !isAuth && !NO_KEY.test(url);
      let replayKey: string | null = null;
      if (mutating) {
        if (!req.idempotencyKey) throw err(400, "INVALID_INPUT", "Idempotency-Key header is required");
        replayKey = `${req.method} ${url} ${req.idempotencyKey}`;
        const fp = stableStringify(body);
        const prior = db.idempotency.get(replayKey);
        if (prior) {
          if (prior.fingerprint !== fp) throw err(409, "IDEMPOTENCY_MISMATCH", "Idempotency key reused with a different payload");
          return structuredClone(prior.response);
        }
      }
      const out = route.handler({ db, params, query, body, req });
      const cloned = out === undefined ? undefined : structuredClone(out);
      if (replayKey) db.idempotency.set(replayKey, { fingerprint: stableStringify(body), response: cloned });
      return cloned;
    },
  };
}
