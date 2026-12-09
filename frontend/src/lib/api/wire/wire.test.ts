import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { ApiError } from "../errors";
import { auditEntrySchema, configDocSchema, configPreviewSchema, customerMembershipSchema, resourceSchemas, sessionRecordSchema, sessionSchema, loginResultSchema } from "../schemas";
import type { Transport, TransportRequest } from "../transport";
import { draftFromValues } from "../../../features/settings/model";
import { createWireTransport, toWireBody, WIRE_KINDS, type WireKind } from "./index";

type Spec = { paths: Record<string, Record<string, Op>>; components: object };
type Op = { requestBody?: { content: { "application/json": { schema: object } } }; responses: Record<string, { content?: { "application/json": { schema: object } } }> };
const spec = JSON.parse(readFileSync(resolve(__dirname, "../../../../contracts/openapi.json"), "utf8")) as Spec;
const ajv = addFormats(new Ajv({ strict: false, allErrors: true }));
const VENUE = "6f1c2a3e-1111-4222-8333-444455556666";
const ID = "11111111-2222-4333-8444-555555555555";
const T = "2026-01-02T03:04:05.000Z";
const op = (method: string, path: string): Op => {
  const o = spec.paths[`/api/v1/admin/venues/{venueId}/${path}`]?.[method];
  if (!o) throw new Error(`not in spec: ${method} ${path}`);
  return o;
};
const bodySchema = (method: string, path: string) => op(method, path).requestBody!.content["application/json"].schema;
const okSchema = (method: string, path: string) => {
  const r = op(method, path).responses;
  return (r["200"] ?? r["201"]).content!["application/json"].schema;
};
const valid = (schema: object, v: unknown) => {
  // $ref targets live under #/components of the document, so the schema is compiled next to them
  const fn = ajv.compile({ ...schema, components: spec.components });
  const ok = fn(v);
  return { ok, errors: fn.errors };
};

/** Fixtures shaped like the published DTOs. */
const WIRE: Record<WireKind, Record<string, unknown>> = {
  "station-types": { id: ID, version: 1, name: "Console lounge", description: "d", active: true, archivedAt: null, createdAt: T, updatedAt: T },
  stations: { id: ID, version: 1, label: "Console 1", typeId: ID, maxPlayers: 4, active: true, archivedAt: null, createdAt: T, updatedAt: T },
  games: { id: ID, version: 1, name: "Kart", pricingMode: "free", compatibleStationIds: [ID], active: true, archivedAt: null, createdAt: T, updatedAt: T },
  accessories: { id: ID, version: 1, name: "Wheel", pricingMode: "addon", totalQty: 3, compatibleStationIds: [], active: true, archivedAt: null, createdAt: T, updatedAt: T },
  assets: { id: ID, version: 1, name: "TV", categoryId: ID, condition: "good", serial: "S1", warrantyEnd: "2027-01-01", status: "in_service", archivedAt: null, createdAt: T, updatedAt: T },
  "asset-categories": { id: ID, version: 1, name: "Displays", active: true, archivedAt: null, createdAt: T, updatedAt: T },
  customers: { id: ID, version: 1, displayName: "Asha", phone: "+911234567890", email: "a@example.test", notes: "n", archivedAt: null, createdAt: T, updatedAt: T },
  maintenance: { id: ID, version: 1, reason: "Fan", stationId: ID, startAt: T, endAt: T, status: "scheduled", createdAt: T, updatedAt: T },
};
const UI_INPUT: Record<WireKind, Record<string, unknown>> = {
  "station-types": { name: "Lounge", description: "d" },
  stations: { name: "Console 1", stationTypeId: ID, capacity: 4, online: true },
  games: { name: "Kart", pricingMode: "free" },
  accessories: { name: "Wheel", stockTotal: 3, pricingMode: "addon" },
  assets: { name: "TV", categoryId: ID, serialNumber: "S1", condition: "good", warrantyUntil: "2027-01-01" },
  "asset-categories": { name: "Displays" },
  customers: { name: "Asha", phone: "+911234567890", email: "a@example.test", notes: null },
  maintenance: { name: "Fan", stationId: ID, startAt: T, endAt: T, note: "Fan" },
};

function recorder(respond: (r: TransportRequest) => unknown) {
  const calls: TransportRequest[] = [];
  const t: Transport = { async request(r) { calls.push(r); return respond(r); } };
  return { calls, wire: createWireTransport(t) };
}

describe("wire adapter against contracts/openapi.json", () => {
  it.each(WIRE_KINDS)("%s: fixture is a valid published response and maps to the UI schema", async (kind) => {
    expect(valid(okSchema("get", `${kind}/{id}`), WIRE[kind]).errors).toBeNull();
    const { wire, calls } = recorder((r) => (r.query?.status === "archived" ? { items: [], nextCursor: null } : r.path.endsWith("/stations") ? { items: [WIRE.stations], nextCursor: null } : WIRE[kind]));
    const ui = await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/${kind}/${ID}` });
    expect(calls.find((c) => c.path.includes(`/${kind}/${ID}`))!.path).toBe(`/api/v1/admin/venues/${VENUE}/${kind}/${ID}`);
    expect(resourceSchemas[kind].safeParse(ui).success, JSON.stringify(ui)).toBe(true);
  });

  it.each(WIRE_KINDS)("%s: create and update bodies satisfy the published request schema", (kind) => {
    const body = toWireBody(kind, UI_INPUT[kind]);
    const create = valid(bodySchema("post", kind), kind === "stations" || kind === "games" || kind === "accessories" || kind === "station-types" || kind === "asset-categories" ? { active: true, ...(kind === "games" || kind === "accessories" ? { pricingMode: "free" } : {}), ...body } : body);
    expect(create.errors).toBeNull();
    const patch = valid(bodySchema("patch", `${kind}/{id}`), { ...body, expectedVersion: 2 });
    expect(patch.errors).toBeNull();
  });

  it("list marks archived items from the status filter and returns a cursor page", async () => {
    const { wire } = recorder(() => ({ items: [WIRE.stations], nextCursor: "c2" }));
    const page = (await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/stations`, query: { status: "archived" } })) as { items: { status: string }[]; nextCursor: string };
    expect(page.items[0].status).toBe("archived");
    expect(page.nextCursor).toBe("c2");
  });

  it("game requests expand station types to station ids", async () => {
    const { wire, calls } = recorder((r) => (r.path.endsWith("/stations") ? { items: [WIRE.stations], nextCursor: null } : WIRE.games));
    await wire.request({ method: "POST", path: `/api/v1/venues/${VENUE}/games`, body: { name: "Kart", compatibleStationTypeIds: [ID] }, idempotencyKey: "k" });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ name: "Kart", compatibleStationIds: [ID], pricingMode: "addon", active: true });
    expect(valid(bodySchema("post", "games"), post.body).errors).toBeNull();
    expect(post.idempotencyKey).toBe("k");
  });

  it("accessory requests expand station types to station ids, and responses read them back (an accessory without stations cannot be booked)", async () => {
    const acc = { ...WIRE.accessories, compatibleStationIds: [ID] };
    const { wire, calls } = recorder((r) => (r.path.endsWith("/stations") ? { items: [WIRE.stations], nextCursor: null } : r.path.endsWith("/accessories") && r.method === "GET" ? { items: [acc], nextCursor: null } : acc));
    const created = (await wire.request({ method: "POST", path: `/api/v1/venues/${VENUE}/accessories`, body: { name: "Wheel", stockTotal: 3, pricingMode: "addon", compatibleStationTypeIds: [WIRE.stations.typeId] }, idempotencyKey: "k" })) as { compatibleStationTypeIds: string[] };
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ name: "Wheel", totalQty: 3, compatibleStationIds: [WIRE.stations.id] });
    expect(post.body).not.toHaveProperty("compatibleStationTypeIds");
    expect(valid(bodySchema("post", "accessories"), post.body).errors).toBeNull();
    expect(created.compatibleStationTypeIds).toEqual([WIRE.stations.typeId]);
  });

  it("keeps a temporary-password session alive: marks it and skips the gated /venues call", async () => {
    const { wire, calls } = recorder((r) => {
      if (r.path === "/api/auth/get-session") return { session: {}, user: { id: "u1", name: "Asha", email: "a@example.test" } };
      if (r.path.endsWith("/me")) return { userId: "u1", email: "a@example.test", mfaVerified: false, mustChangePassword: true, grants: [] };
      throw new Error(`unexpected ${r.path}`);
    });
    const s = await wire.request({ method: "GET", path: "/api/auth/get-session" });
    expect(sessionSchema.parse(s)).toMatchObject({ mustChangePassword: true, venues: [] });
    expect(calls.some((c) => c.path.endsWith("/venues"))).toBe(false);
  });

  it("composes Better Auth session, /me and /venues into the UI session", async () => {
    const { wire } = recorder((r) => {
      if (r.path === "/api/auth/get-session") return { session: {}, user: { id: "u1", name: "Asha", email: "a@example.test" } };
      if (r.path.endsWith("/me")) return { userId: "u1", email: "a@example.test", mfaVerified: true, grants: [{ orgId: ID, venueId: null, role: "org_admin", permissions: [] }] };
      return { items: [{ id: VENUE, orgId: ID, name: "Zone", timezone: "Asia/Kolkata", currency: "INR" }], nextCursor: null };
    });
    const s = await wire.request({ method: "GET", path: "/api/auth/get-session" });
    expect(sessionSchema.parse(s)).toMatchObject({ user: { role: "owner" }, mfaVerified: true, venues: [{ id: VENUE }] });
    expect((s as { mustChangePassword?: boolean }).mustChangePassword).toBeUndefined();
  });

  const sessionWith = (grants: unknown[], venueIds: string[]) =>
    recorder((r) => {
      if (r.path === "/api/auth/get-session") return { session: {}, user: { id: "u1", name: "Asha", email: "a@example.test" } };
      if (r.path.endsWith("/me")) return { userId: "u1", email: "a@example.test", mfaVerified: true, grants };
      return { items: venueIds.map((id) => ({ id, orgId: ID, name: id, timezone: "Asia/Kolkata", currency: "INR" })), nextCursor: null };
    }).wire.request({ method: "GET", path: "/api/auth/get-session" });

  it("derives the role per venue from the grants scoped to that venue", async () => {
    const A = "aaaaaaaa-1111-4222-8333-444455556666";
    const B = "bbbbbbbb-1111-4222-8333-444455556666";
    const s = sessionSchema.parse(
      await sessionWith([{ orgId: ID, venueId: A, role: "venue_admin", permissions: [] }, { orgId: ID, venueId: B, role: "org_admin", permissions: [] }], [A, B]),
    );
    expect(s.venueRoles).toEqual({ [A]: "manager", [B]: "owner" });
    expect(s.user.role).toBe("manager");
  });

  it("applies organization wide grants to every venue", async () => {
    const A = "aaaaaaaa-1111-4222-8333-444455556666";
    const B = "bbbbbbbb-1111-4222-8333-444455556666";
    const s = sessionSchema.parse(
      await sessionWith([{ orgId: ID, venueId: null, role: "org_admin", permissions: [] }, { orgId: ID, venueId: B, role: "venue_admin", permissions: [] }], [A, B]),
    );
    expect(s.venueRoles).toEqual({ [A]: "owner", [B]: "owner" });
  });

  it("ignores staff grants: a staff-only user has no venue access (U-12)", async () => {
    const A = "aaaaaaaa-1111-4222-8333-444455556666";
    const B = "bbbbbbbb-1111-4222-8333-444455556666";
    const s = sessionSchema.parse(
      await sessionWith([{ orgId: ID, venueId: A, role: "staff", permissions: [] }, { orgId: ID, venueId: B, role: "venue_admin", permissions: [] }], [A, B]),
    );
    expect(s.venues.map((v) => v.id)).toEqual([B]);
    expect(s.venueRoles).toEqual({ [B]: "manager" });
    const none = sessionSchema.parse(await sessionWith([{ orgId: ID, venueId: null, role: "staff", permissions: [] }], [A]));
    expect(none.venues).toEqual([]);
  });

  it("rejects the removed operator role in the session schema", () => {
    expect(() => sessionSchema.parse({ user: { id: "u", name: "n", email: "e", role: "operator" }, venues: [], mfaVerified: true })).toThrow();
  });

  it("accepts a session without venues", async () => {
    const s = sessionSchema.parse(await sessionWith([{ orgId: ID, venueId: null, role: "org_admin", permissions: [] }], []));
    expect(s.venues).toEqual([]);
  });

  it("maps twoFactorRedirect to mfa_required and a missing session to 401", async () => {
    const mfa = recorder(() => ({ twoFactorRedirect: true }));
    expect(loginResultSchema.parse(await mfa.wire.request({ method: "POST", path: "/api/auth/sign-in/email", body: {} }))).toEqual({ status: "mfa_required" });
    const none = recorder(() => null);
    await expect(none.wire.request({ method: "GET", path: "/api/auth/get-session" })).rejects.toBeInstanceOf(ApiError);
  });

  it("reports a correct password on an account without an authenticator as mfa_enrollment_required, not a failed login", async () => {
    const enroll = recorder((r) => {
      if (r.path === "/api/auth/sign-in/email") return { token: "t", user: { id: "u1" } };
      if (r.path === "/api/auth/get-session") return { session: {}, user: { id: "u1", name: "Asha", email: "a@example.test" } };
      throw new ApiError({ status: 401, code: "MFA_REQUIRED", message: "enroll", details: { reason: "enrollment_required" } });
    });
    expect(loginResultSchema.parse(await enroll.wire.request({ method: "POST", path: "/api/auth/sign-in/email", body: {} }))).toEqual({ status: "mfa_enrollment_required" });
    // any other MFA_REQUIRED reason (for example a step up) is still an error
    const stepUp = recorder((r) => {
      if (r.path === "/api/auth/sign-in/email") return { token: "t" };
      if (r.path === "/api/auth/get-session") return { session: {}, user: { id: "u1" } };
      throw new ApiError({ status: 401, code: "MFA_REQUIRED", message: "step up", details: { reason: "step_up_required" } });
    });
    await expect(stepUp.wire.request({ method: "POST", path: "/api/auth/sign-in/email", body: {} })).rejects.toBeInstanceOf(ApiError);
  });

  it("only adds the /admin prefix to other API paths", async () => {
    const { wire, calls } = recorder(() => ({ items: [], nextCursor: null }));
    await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/jobs/status` });
    expect(calls[0].path).toBe(`/api/v1/admin/venues/${VENUE}/jobs/status`);
  });

  it("renames wire field error paths back to UI field names", async () => {
    const { wire } = recorder(() => {
      throw new ApiError({ status: 400, code: "INVALID_INPUT", message: "bad", fieldErrors: { displayName: ["required"], phone: ["bad"] } });
    });
    const err = await wire.request({ method: "POST", path: `/api/v1/venues/${VENUE}/customers`, body: { name: "" }, idempotencyKey: "k" }).catch((e) => e);
    expect((err as ApiError).fieldErrors).toEqual({ name: ["required"], phone: ["bad"] });
  });
});

// ---------------------------------------------------------------------------------------------
// Config mapper. The backend validates payloads with zod (bmz-backend config/policy-schemas.ts);
// the OpenAPI document only says `additionalProperties: true` for them. These JSON schemas are a
// line by line mirror of those zod schemas so that adapter output is checked with ajv.
// ---------------------------------------------------------------------------------------------
const TIME = "^([01]\\d|2[0-3]):[0-5]\\d$";
const DATE = "^\\d{4}-\\d{2}-\\d{2}$";
const int = (min: number, max?: number) => ({ type: "integer", minimum: min, ...(max === undefined ? {} : { maximum: max }) });
const strict = (properties: Record<string, object>, required: string[]) => ({ type: "object", additionalProperties: false, properties, required });
const POLICY_SCHEMAS: Record<string, object> = {
  booking_rules: strict(
    {
      kind: { const: "booking_rules" },
      slotIntervalMinutes: int(5, 120),
      leadTimeMinutes: int(0, 1440),
      horizonDays: int(1, 365),
      allowedDurationsMinutes: { type: "array", minItems: 1, maxItems: 48, items: int(1, 1440) },
      minDurationMinutes: int(1, 1440),
      maxDurationMinutes: int(1, 1440),
    },
    ["kind"],
  ),
  showup: strict({ kind: { const: "showup" }, graceMinutes: int(0, 240) }, ["kind"]),
  hold: strict({ kind: { const: "hold" }, holdMinutes: int(1, 60) }, ["kind"]),
  shift: strict({ kind: { const: "shift" }, searchHorizonHours: int(1, 168), maxSuccessfulShifts: int(0, 1) }, ["kind"]),
  cancellation: {
    ...strict(
      { kind: { const: "cancellation" }, mode: { enum: ["none", "fixed", "percent"] }, fixedMinor: { type: "string", pattern: "^\\d+$" }, percent: { type: "number", minimum: 0, maximum: 100 }, freeUntilMinutesBefore: int(0) },
      ["kind", "mode"],
    ),
    allOf: [
      { if: { properties: { mode: { const: "fixed" } } }, then: { required: ["fixedMinor"], not: { required: ["percent"] } } },
      { if: { properties: { mode: { const: "percent" } } }, then: { required: ["percent"], not: { required: ["fixedMinor"] } } },
      { if: { properties: { mode: { const: "none" } } }, then: { not: { anyOf: [{ required: ["fixedMinor"] }, { required: ["percent"] }] } } },
    ],
  },
};
const SCHEDULE_SCHEMA = strict(
  {
    weekly: { type: "array", minItems: 1, maxItems: 28, items: strict({ weekday: int(0, 6), opensLocal: { type: "string", pattern: TIME }, closesLocal: { type: "string", pattern: TIME }, overnight: { type: "boolean" } }, ["weekday", "opensLocal", "closesLocal"]) },
    exceptions: {
      type: "array",
      maxItems: 400,
      items: strict(
        { startDate: { type: "string", pattern: DATE }, endDate: { type: "string", pattern: DATE }, closed: { type: "boolean" }, opensLocal: { type: "string", pattern: TIME }, closesLocal: { type: "string", pattern: TIME }, label: { type: "string", maxLength: 200 } },
        ["startDate", "endDate"],
      ),
    },
  },
  ["weekly"],
);
const TARIFF_SCHEMA = strict(
  {
    lines: {
      type: "array",
      minItems: 1,
      maxItems: 5000,
      items: strict(
        {
          targetKind: { enum: ["station", "station_type", "game", "accessory"] },
          targetId: { type: "string", format: "uuid" },
          playerCount: { type: ["integer", "null"], minimum: 1 },
          durationMinutes: int(1),
          amountMinor: { type: "string", pattern: "^\\d{1,15}$" },
          mode: { enum: ["base", "addon", "own"] },
        },
        ["targetKind", "targetId", "durationMinutes", "amountMinor"],
      ),
    },
  },
  ["lines"],
);
const check = (schema: object, v: unknown) => valid(schema, v).errors;

/** Mirror of the superRefine of bookingRules in policy-schemas.ts (not expressible in JSON schema). */
function durationProblems(rb: { slotIntervalMinutes?: number; allowedDurationsMinutes?: number[]; minDurationMinutes?: number; maxDurationMinutes?: number }): string[] {
  const out: string[] = [];
  const slot = rb.slotIntervalMinutes ?? 15;
  const list = rb.allowedDurationsMinutes;
  if (list) {
    if (new Set(list).size !== list.length) out.push("unique");
    for (const d of list) {
      if (d % slot !== 0) out.push(`multiple:${d}`);
      if (rb.minDurationMinutes !== undefined && d < rb.minDurationMinutes) out.push(`min:${d}`);
      if (rb.maxDurationMinutes !== undefined && d > rb.maxDurationMinutes) out.push(`max:${d}`);
    }
  }
  if (rb.minDurationMinutes !== undefined && rb.maxDurationMinutes !== undefined && rb.minDurationMinutes > rb.maxDurationMinutes) out.push("bounds");
  return out;
}

/** Mirror of the superRefine of schedulePayload: windows must not overlap, including overnight and the Sunday to Monday wrap. */
function overlapProblems(weekly: { weekday: number; opensLocal: string; closesLocal: string; overnight?: boolean }[]): number[] {
  const WEEK = 7 * 1440;
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const spans = weekly.map((w) => {
    const o = mins(w.opensLocal);
    const c = mins(w.closesLocal);
    const len = w.overnight || c <= o ? c + 1440 - o : c - o;
    return { s: w.weekday * 1440 + o, e: w.weekday * 1440 + o + len };
  });
  const bad: number[] = [];
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length; j++) {
      const a = spans[i];
      const b = spans[j];
      if ([0, WEEK, -WEEK].some((x) => a.s < b.e + x && b.s + x < a.e)) {
        bad.push(j);
        break;
      }
    }
  }
  return bad;
}

const TYPE_A = "aaaaaaaa-1111-4222-8333-444455556666";
const TYPE_B = "bbbbbbbb-1111-4222-8333-444455556666";
const GAME = "cccccccc-1111-4222-8333-444455556666";
const ROW = (n: number, extra: Record<string, unknown> = {}) => ({ id: `0000000${n}-1111-4222-8333-444455556666`, orgId: ID, venueId: VENUE, versionNo: n, effectiveAt: T, actorUserId: ID, createdAt: `2026-01-0${n}T00:00:00.000Z`, ...extra });
const line = (targetKind: string, targetId: string, durationMinutes: number, amountMinor: string, mode = "base", playerCount: number | null = null) => ({ targetKind, targetId, playerCount, durationMinutes, amountMinor, mode });

interface Fixtures { pricing: unknown; policies: unknown; schedule: unknown; types: string[]; /** Seats of the one station of each type; default 12. */ seats?: Record<string, number> }
function backend(fx: Fixtures) {
  const posts: TransportRequest[] = [];
  const { calls, wire } = recorder((r) => {
    if (r.method === "POST") {
      posts.push(r);
      if (r.path.endsWith("/preview")) return { affectedBookingIds: [], validationErrors: [] };
      return { id: ID, area: "x", kind: "x", versionNo: 1, effectiveAt: T, affectedBookingIds: [] };
    }
    if (r.path.endsWith("/venues")) return { items: [{ id: VENUE, orgId: ID, name: "Zone", timezone: "Asia/Kolkata", currency: "INR" }], nextCursor: null };
    if (r.path.endsWith("/station-types")) return { items: fx.types.map((id) => ({ id, version: 1, name: id, active: true, createdAt: T, updatedAt: T })), nextCursor: null };
    if (r.path.endsWith("/stations")) return { items: fx.types.map((id) => ({ id: `st-${id}`, typeId: id, label: id, maxPlayers: fx.seats?.[id] ?? 12, active: true })), nextCursor: null };
    if (r.path.endsWith("/pricing")) return fx.pricing;
    if (r.path.endsWith("/policies")) return fx.policies;
    if (r.path.endsWith("/schedule")) return fx.schedule;
    throw new Error(`unexpected ${r.method} ${r.path}`);
  });
  return { calls, posts, wire };
}
const ui = (area: string, suffix = "") => `/api/v1/venues/${VENUE}/${area}${suffix}`;

const PRICING_FX = {
  latestVersionNo: 2,
  currentVersionId: ROW(2).id,
  currentLines: [line("station_type", TYPE_A, 60, "20000"), line("station_type", TYPE_A, 30, "12000"), line("station_type", TYPE_B, 60, "20000"), line("station_type", TYPE_B, 30, "12000"), line("game", GAME, 60, "5000", "addon")],
  versions: [ROW(2), ROW(1)],
};
const POLICIES_FX = {
  latestVersionNo: { booking_rules: 1, showup: 2, hold: 0, shift: 0, cancellation: 1 },
  current: {
    booking_rules: { kind: "booking_rules", slotIntervalMinutes: 15, leadTimeMinutes: 10, horizonDays: 60 },
    showup: { kind: "showup", graceMinutes: 15 },
    hold: { kind: "hold", holdMinutes: 10 },
    shift: { kind: "shift", searchHorizonHours: 72, maxSuccessfulShifts: 1 },
    cancellation: { kind: "cancellation", mode: "percent", percent: 20, freeUntilMinutesBefore: 60 },
  },
  currentVersionIds: {},
  versions: [
    ROW(1, { kind: "booking_rules", payload: { kind: "booking_rules", slotIntervalMinutes: 15, leadTimeMinutes: 10, horizonDays: 60 }, createdAt: "2026-01-01T00:00:00.000Z" }),
    ROW(1, { id: "10000000-1111-4222-8333-444455556666", kind: "showup", payload: { kind: "showup", graceMinutes: 10 }, createdAt: "2026-01-02T00:00:00.000Z" }),
    ROW(2, { id: "20000000-1111-4222-8333-444455556666", kind: "showup", payload: { kind: "showup", graceMinutes: 15 }, createdAt: "2026-01-03T00:00:00.000Z" }),
    ROW(1, { id: "30000000-1111-4222-8333-444455556666", kind: "cancellation", payload: { kind: "cancellation", mode: "percent", percent: 20, freeUntilMinutesBefore: 60 }, createdAt: "2026-01-04T00:00:00.000Z" }),
  ],
};
const SCHEDULE_PAYLOAD = {
  weekly: [
    { weekday: 1, opensLocal: "10:00", closesLocal: "23:00", overnight: false },
    { weekday: 5, opensLocal: "18:00", closesLocal: "02:00", overnight: true },
    { weekday: 0, opensLocal: "11:00", closesLocal: "22:00", overnight: false },
  ],
  exceptions: [
    { startDate: "2026-08-15", endDate: "2026-08-15", closed: true, label: "Independence Day" },
    { startDate: "2026-12-24", endDate: "2026-12-26", closed: true, label: "Renovation" },
    { startDate: "2026-11-01", endDate: "2026-11-01", closed: false, opensLocal: "12:00", closesLocal: "18:00", label: "Short day" },
  ],
};
const SCHEDULE_FX = { latestVersionNo: 1, currentVersionId: ROW(1).id, current: SCHEDULE_PAYLOAD, versions: [ROW(1, { kind: "schedule", payload: SCHEDULE_PAYLOAD })] };

describe("config mapper against the published config endpoints", () => {
  it("published GET, preview and publish envelopes match the OpenAPI document", () => {
    for (const area of ["pricing", "policies", "schedule"]) {
      const get = `${area}`;
      expect(check(okSchema("get", get), area === "pricing" ? PRICING_FX : area === "policies" ? POLICIES_FX : SCHEDULE_FX)).toBeNull();
      expect(check(okSchema("post", `${area}/preview`), { affectedBookingIds: [ID], validationErrors: [{ path: "x", message: "m" }] })).toBeNull();
      const publishBody = { expectedVersion: 0, payload: {}, effectiveAt: T, resolution: { acknowledgeExistingBookings: true, note: "n" } };
      expect(check(bodySchema("post", `${area}/versions`), publishBody)).toBeNull();
      // the contract describes `resolution` loosely, but the backend schema is strict; the mirror pins it
      expect(check(bodySchema("post", `${area}/versions`), { ...publishBody, values: {} })).not.toBeNull();
    }
  });

  it("UI config documents parse with the UI schema", async () => {
    const { wire } = backend({ pricing: PRICING_FX, policies: POLICIES_FX, schedule: SCHEDULE_FX, types: [TYPE_A, TYPE_B] });
    for (const area of ["pricing", "policies", "schedule"]) {
      const doc = await wire.request({ method: "GET", path: ui(area) });
      expect(configDocSchema.safeParse(doc).success, JSON.stringify(doc)).toBe(true);
      const versions = (await wire.request({ method: "GET", path: ui(area, "/versions") })) as unknown[];
      expect(versions.length).toBeGreaterThan(0);
      for (const v of versions) expect(configDocSchema.safeParse(v).success, JSON.stringify(v)).toBe(true);
    }
    expect(configPreviewSchema.safeParse({ affectedBookingIds: [], validationErrors: [] }).success).toBe(true);
  });

  describe("pricing", () => {
    it("reads one shared tariff and keeps lines the form cannot edit", async () => {
      const { wire, calls } = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A, TYPE_B] });
      const doc = (await wire.request({ method: "GET", path: ui("pricing") })) as { version: number; publishedAt: string; unsupported: string[]; values: Record<string, unknown> };
      expect(calls.some((c) => c.path === `/api/v1/admin/venues/${VENUE}/pricing`)).toBe(true);
      expect(doc).toMatchObject({ version: 2, publishedAt: ROW(2).createdAt, unsupported: [] });
      expect(doc.values).toMatchObject({ ratePerHourMinor: 20000, currency: "INR", durationTariffs: [{ minutes: 30, priceMinor: 12000 }], playerPrices: [], targetLines: [{ targetKind: "game", targetId: GAME, mode: "addon", players: 0, minutes: 60, priceMinor: 5000 }], preservedLines: [] });
    });

    it("maps lines with a player count to player prices and writes them back as tariff lines", async () => {
      const withPlayers = { ...PRICING_FX, currentLines: [TYPE_A, TYPE_B].flatMap((t) => [line("station_type", t, 60, "20000"), line("station_type", t, 60, "28000", "base", 4), line("station_type", t, 30, "12000")]) };
      const { wire, posts } = backend({ pricing: withPlayers, policies: null, schedule: null, types: [TYPE_A, TYPE_B] });
      const doc = (await wire.request({ method: "GET", path: ui("pricing") })) as { values: Record<string, unknown> };
      expect(doc.values).toMatchObject({ ratePerHourMinor: 20000, durationTariffs: [{ minutes: 30, priceMinor: 12000 }], playerPrices: [{ players: 4, minutes: 60, priceMinor: 28000 }] });
      await wire.request({ method: "POST", path: ui("pricing", "/versions"), body: { values: { ...doc.values, playerPrices: [{ players: 4, minutes: 60, priceMinor: 28000 }, { players: 6, minutes: 30, priceMinor: 18000 }] }, expectedVersion: 2 }, idempotencyKey: "k" });
      const body = posts[0].body as { payload: { lines: ReturnType<typeof line>[] } };
      expect(check(TARIFF_SCHEMA, body.payload)).toBeNull();
      expect(check(bodySchema("post", "pricing/versions"), posts[0].body)).toBeNull();
      expect(body.payload.lines.filter((l) => l.targetId === TYPE_A && l.playerCount !== null).map((l) => [l.playerCount, l.durationMinutes, l.amountMinor])).toEqual([[4, 60, "28000"], [6, 30, "18000"]]);
    });

    it("only prices a station type for the party sizes it seats, and still reads that as one shared tariff", async () => {
      const seats = { [TYPE_A]: 4, [TYPE_B]: 1 };
      const { wire, posts } = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A, TYPE_B], seats });
      const values = { currency: "INR", ratePerHourMinor: 20000, durationTariffs: [], playerPrices: [{ players: 2, minutes: 60, priceMinor: 30000 }, { players: 4, minutes: 60, priceMinor: 50000 }], targetLines: [], preservedLines: [] };
      await wire.request({ method: "POST", path: ui("pricing", "/versions"), body: { values, expectedVersion: 2 }, idempotencyKey: "k" });
      const lines = (posts[0].body as { payload: { lines: ReturnType<typeof line>[] } }).payload.lines;
      expect(lines.filter((l) => l.targetId === TYPE_A && l.playerCount !== null).map((l) => l.playerCount)).toEqual([2, 4]);
      expect(lines.filter((l) => l.targetId === TYPE_B && l.playerCount !== null)).toEqual([]);
      // and what we wrote reads back without being flagged as "prices differ between station types"
      const back = { ...PRICING_FX, currentLines: lines };
      const again = backend({ pricing: back, policies: null, schedule: null, types: [TYPE_A, TYPE_B], seats });
      const doc = (await again.wire.request({ method: "GET", path: ui("pricing") })) as { values: Record<string, unknown> };
      expect(doc.values.playerPrices).toMatchObject([{ players: 2 }, { players: 4 }]);
    });

    it("player prices that differ per station type are refused, not merged", async () => {
      const diff = { ...PRICING_FX, currentLines: [line("station_type", TYPE_A, 60, "20000", "base", 4), line("station_type", TYPE_B, 60, "20000")] };
      const { wire } = backend({ pricing: diff, policies: null, schedule: null, types: [TYPE_A, TYPE_B] });
      await expect(wire.request({ method: "GET", path: ui("pricing") })).rejects.toMatchObject({ code: "CONFIG_UNSUPPORTED" });
    });

    it("publishes a tariff line per station type that satisfies the backend schema", async () => {
      const { wire, posts } = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A, TYPE_B] });
      const doc = (await wire.request({ method: "GET", path: ui("pricing") })) as { values: Record<string, unknown> };
      const values = { ...doc.values, ratePerHourMinor: 25000, durationTariffs: [{ minutes: 30, priceMinor: 14000 }, { minutes: 120, priceMinor: 45000 }] };
      await wire.request({ method: "POST", path: ui("pricing", "/versions"), body: { values, resolution: "keep-existing", expectedVersion: 2 }, idempotencyKey: "k1" });
      const post = posts[0];
      expect(post.path).toBe(`/api/v1/admin/venues/${VENUE}/pricing/versions`);
      expect(post.idempotencyKey).toBe("k1");
      expect(check(bodySchema("post", "pricing/versions"), post.body)).toBeNull();
      const body = post.body as { expectedVersion: number; payload: { lines: ReturnType<typeof line>[] }; resolution: unknown };
      expect(check(TARIFF_SCHEMA, body.payload)).toBeNull();
      expect(body.expectedVersion).toBe(2);
      expect(body.resolution).toEqual({ acknowledgeExistingBookings: true, note: expect.stringContaining("original terms") });
      expect(body.payload.lines).toHaveLength(7);
      expect(body.payload.lines.filter((l) => l.targetId === TYPE_B).map((l) => [l.durationMinutes, l.amountMinor])).toEqual([[60, "25000"], [30, "14000"], [120, "45000"]]);
      expect(body.payload.lines).toContainEqual(line("game", GAME, 60, "5000", "addon"));
    });

    it("refuses to show prices that differ per station type", async () => {
      const diff = { ...PRICING_FX, currentLines: [line("station_type", TYPE_A, 60, "20000"), line("station_type", TYPE_B, 60, "30000")] };
      const { wire } = backend({ pricing: diff, policies: null, schedule: null, types: [TYPE_A, TYPE_B] });
      await expect(wire.request({ method: "GET", path: ui("pricing") })).rejects.toMatchObject({ code: "CONFIG_UNSUPPORTED" });
    });

    it("an empty tariff is shown as unpublished, not defaulted", async () => {
      const { wire } = backend({ pricing: { latestVersionNo: 0, currentVersionId: null, currentLines: [], versions: [] }, policies: null, schedule: null, types: [TYPE_A] });
      const doc = (await wire.request({ method: "GET", path: ui("pricing") })) as { version: number; publishedAt: null; values: Record<string, unknown> };
      expect(doc).toMatchObject({ version: 0, publishedAt: null });
      expect(doc.values).not.toHaveProperty("ratePerHourMinor");
    });

    it("preview rejects a currency other than the venue currency before calling the backend", async () => {
      const { wire, posts } = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A, TYPE_B] });
      const r = (await wire.request({
        method: "POST",
        path: ui("pricing", "/preview"),
        body: { values: { ratePerHourMinor: 1, currency: "USD", durationTariffs: [], playerPrices: [] } },
      })) as { validationErrors: { path: string }[] };
      expect(r.validationErrors.map((e) => e.path)).toEqual(["currency"]);
      expect(posts).toHaveLength(0);
    });

    it("preview and publish carry effectiveAt to the backend and validate against the contract", async () => {
      const when = "2030-01-01T00:00:00.000Z";
      const { wire, posts } = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A] });
      const values = { ratePerHourMinor: 100, currency: "INR", durationTariffs: [], playerPrices: [] };
      await wire.request({ method: "POST", path: ui("pricing", "/preview"), body: { values, effectiveAt: when } });
      await wire.request({ method: "POST", path: ui("pricing", "/versions"), body: { values, expectedVersion: 2, effectiveAt: when }, idempotencyKey: "k" });
      expect(posts[0].body).toMatchObject({ effectiveAt: when });
      expect(posts[1].body).toMatchObject({ effectiveAt: when, expectedVersion: 2 });
      expect(check(bodySchema("post", "pricing/versions"), posts[1].body)).toBeNull();
      const none = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A] });
      await none.wire.request({ method: "POST", path: ui("pricing", "/versions"), body: { values, expectedVersion: 2 }, idempotencyKey: "k" });
      expect(none.posts[0].body).not.toHaveProperty("effectiveAt");
    });

    it("preview sends the payload wrapper the backend reads", async () => {
      const { wire, posts } = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A] });
      await wire.request({ method: "POST", path: ui("pricing", "/preview"), body: { values: { ratePerHourMinor: 100, currency: "INR", durationTariffs: [], playerPrices: [] } } });
      expect(check(TARIFF_SCHEMA, (posts[0].body as { payload: unknown }).payload)).toBeNull();
    });

    it("history lists versions and only the current one carries values", async () => {
      const { wire } = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A, TYPE_B] });
      const v = (await wire.request({ method: "GET", path: ui("pricing", "/versions") })) as { version: number; values: Record<string, unknown> }[];
      expect(v.map((x) => x.version)).toEqual([2, 1]);
      expect(Object.keys(v[0].values).length).toBeGreaterThan(0);
      expect(v[1].values).toEqual({});
    });
  });

  describe("policies (settings)", () => {
    it("maps the five policy kinds to the settings form including shift allowance and durations", async () => {
      const { wire } = backend({ pricing: null, policies: POLICIES_FX, schedule: null, types: [] });
      const doc = (await wire.request({ method: "GET", path: ui("policies") })) as { version: number; unsupported: string[]; values: Record<string, unknown> };
      expect(doc.version).toBe(4);
      expect(doc.unsupported).toEqual(["backupRetentionDays"]);
      expect(doc.values).toEqual({
        gridMinutes: 15, bookingHorizonDays: 60, bookingLeadTimeMinutes: 10, showUpGraceMinutes: 15, holdMinutes: 10, shiftSearchHorizonHours: 72, shiftAllowance: 1,
        cancellationFeeMode: "percent", cancellationFeePercent: 20, cancellationFeeFixedMinor: null, cancellationDeadlineMinutes: 60,
      });
    });

    it("publishes only the changed kinds, each with its own expected version and idempotency key", async () => {
      const { wire, posts } = backend({ pricing: null, policies: POLICIES_FX, schedule: null, types: [] });
      const doc = (await wire.request({ method: "GET", path: ui("policies") })) as { values: Record<string, unknown> };
      const values = { ...doc.values, showUpGraceMinutes: 20, cancellationFeeMode: "fixed", cancellationFeeFixedMinor: 5000, cancellationFeePercent: null };
      await wire.request({ method: "POST", path: ui("policies", "/versions"), body: { values, expectedVersion: 4 }, idempotencyKey: "k" });
      expect(posts.map((p) => p.idempotencyKey)).toEqual(["k:showup", "k:cancellation"]);
      expect(posts.map((p) => (p.body as { expectedVersion: number }).expectedVersion)).toEqual([2, 1]);
      for (const p of posts) {
        const body = p.body as { payload: { kind: string } };
        expect(check(bodySchema("post", "policies/versions"), p.body)).toBeNull();
        expect(check(POLICY_SCHEMAS[body.payload.kind], body.payload), JSON.stringify(body.payload)).toBeNull();
      }
      expect(posts[1].body).toMatchObject({ payload: { mode: "fixed", fixedMinor: "5000", freeUntilMinutesBefore: 60 } });
    });

    it("publishes shift allowance and allowed durations in the kind payloads", async () => {
      const { wire, posts } = backend({ pricing: null, policies: POLICIES_FX, schedule: null, types: [] });
      const doc = (await wire.request({ method: "GET", path: ui("policies") })) as { values: Record<string, unknown> };
      const values = { ...doc.values, shiftAllowance: 0, allowedDurationsMinutes: [30, 60, 90], minDurationMinutes: 30, maxDurationMinutes: 120 };
      await wire.request({ method: "POST", path: ui("policies", "/versions"), body: { values, expectedVersion: 4, effectiveAt: "2030-01-01T00:00:00.000Z" }, idempotencyKey: "k" });
      expect(posts.map((p) => (p.body as { payload: { kind: string } }).payload.kind)).toEqual(["booking_rules", "shift"]);
      for (const p of posts) {
        const body = p.body as { payload: { kind: string } };
        expect(check(bodySchema("post", "policies/versions"), p.body)).toBeNull();
        expect(check(POLICY_SCHEMAS[body.payload.kind], body.payload), JSON.stringify(body.payload)).toBeNull();
        expect(p.body).toMatchObject({ effectiveAt: "2030-01-01T00:00:00.000Z" });
      }
      expect(posts[0].body).toMatchObject({ payload: { allowedDurationsMinutes: [30, 60, 90], minDurationMinutes: 30, maxDurationMinutes: 120 } });
      expect(posts[1].body).toMatchObject({ payload: { maxSuccessfulShifts: 0 } });
      expect(durationProblems((posts[0].body as { payload: Parameters<typeof durationProblems>[0] }).payload)).toEqual([]);
    });

    it("the duration rules mirror the backend refinement", () => {
      expect(durationProblems({ slotIntervalMinutes: 30, allowedDurationsMinutes: [30, 45] })).toEqual(["multiple:45"]);
      expect(durationProblems({ allowedDurationsMinutes: [30, 30] })).toEqual(["unique"]);
      expect(durationProblems({ allowedDurationsMinutes: [30, 120], minDurationMinutes: 60, maxDurationMinutes: 90 })).toEqual(["min:30", "max:120"]);
      expect(durationProblems({ minDurationMinutes: 90, maxDurationMinutes: 60 })).toEqual(["bounds"]);
    });

    it("a booking_rules payload with a past or invalid duration list is rejected by the mirror schema", () => {
      expect(check(POLICY_SCHEMAS.booking_rules, { kind: "booking_rules", allowedDurationsMinutes: [] })).not.toBeNull();
      expect(check(POLICY_SCHEMAS.shift, { kind: "shift", maxSuccessfulShifts: 2 })).not.toBeNull();
    });

    it("reports which kinds were published when a later kind fails", async () => {
      const posts: TransportRequest[] = [];
      const { wire } = recorder((r) => {
        if (r.method === "GET") return POLICIES_FX;
        posts.push(r);
        if (posts.length === 2) throw new ApiError({ status: 503, code: "UNAVAILABLE", message: "down" });
        return { id: ID, area: "x", kind: "x", versionNo: 1, effectiveAt: T, affectedBookingIds: [] };
      });
      const doc = (await wire.request({ method: "GET", path: ui("policies") })) as { values: Record<string, unknown> };
      const values = { ...doc.values, showUpGraceMinutes: 20, cancellationFeeMode: "fixed", cancellationFeeFixedMinor: 5000, cancellationFeePercent: null };
      const err = (await wire.request({ method: "POST", path: ui("policies", "/versions"), body: { values, expectedVersion: 4 }, idempotencyKey: "k" }).catch((e) => e)) as ApiError;
      expect(err).toMatchObject({ code: "CONFIG_PARTIAL_PUBLISH", status: 503, details: { published: ["showup"], notPublished: ["cancellation"], cause: "UNAVAILABLE" } });
      expect(err.message).toContain("Published: show-up grace");
      expect(err.message).toContain("Not published: cancellation fee");
    });

    it("keeps the published kinds when the connection drops after the first kind (network error, status 0)", async () => {
      let posts = 0;
      const { wire } = recorder((r) => {
        if (r.method === "GET") return POLICIES_FX;
        if (++posts === 2) throw new ApiError({ status: 0, code: "NETWORK_ERROR", message: "Failed to fetch" });
        return { id: ID, area: "x", kind: "x", versionNo: 1, effectiveAt: T, affectedBookingIds: [] };
      });
      const doc = (await wire.request({ method: "GET", path: ui("policies") })) as { values: Record<string, unknown> };
      const values = { ...doc.values, showUpGraceMinutes: 20, cancellationFeeMode: "fixed", cancellationFeeFixedMinor: 5000, cancellationFeePercent: null };
      const err = (await wire.request({ method: "POST", path: ui("policies", "/versions"), body: { values, expectedVersion: 4 }, idempotencyKey: "k" }).catch((e) => e)) as ApiError;
      expect(err).toMatchObject({ code: "CONFIG_PARTIAL_PUBLISH", details: { published: ["showup"], notPublished: ["cancellation"], cause: "NETWORK_ERROR" } });
      expect(err.message).toContain("Published: show-up grace");
      expect(err.message).toContain("cancellation fee may or may not have been saved");
    });

    it("keeps the published kinds when a later kind fails with a non-API error", async () => {
      let posts = 0;
      const { wire } = recorder((r) => {
        if (r.method === "GET") return POLICIES_FX;
        if (++posts === 2) throw new TypeError("boom");
        return { id: ID, area: "x", kind: "x", versionNo: 1, effectiveAt: T, affectedBookingIds: [] };
      });
      const doc = (await wire.request({ method: "GET", path: ui("policies") })) as { values: Record<string, unknown> };
      const values = { ...doc.values, showUpGraceMinutes: 20, cancellationFeeMode: "fixed", cancellationFeeFixedMinor: 5000, cancellationFeePercent: null };
      const err = (await wire.request({ method: "POST", path: ui("policies", "/versions"), body: { values, expectedVersion: 4 }, idempotencyKey: "k" }).catch((e) => e)) as ApiError;
      expect(err).toMatchObject({ code: "CONFIG_PARTIAL_PUBLISH", details: { published: ["showup"], cause: "UNKNOWN" } });
    });

    it("a failure of the first kind is passed through unchanged", async () => {
      const { wire } = recorder((r) => {
        if (r.method === "GET") return POLICIES_FX;
        throw new ApiError({ status: 503, code: "UNAVAILABLE", message: "down" });
      });
      const err = await wire.request({ method: "POST", path: ui("policies", "/versions"), body: { values: { showUpGraceMinutes: 20 }, expectedVersion: 4 }, idempotencyKey: "k" }).catch((e) => e);
      expect(err).toMatchObject({ code: "UNAVAILABLE" });
    });

    it("every kind payload built from the form satisfies its backend schema", async () => {
      const { wire, posts } = backend({ pricing: null, policies: POLICIES_FX, schedule: null, types: [] });
      const values = { gridMinutes: 30, bookingHorizonDays: 90, bookingLeadTimeMinutes: 0, showUpGraceMinutes: 5, holdMinutes: 12, shiftSearchHorizonHours: 24, shiftAllowance: 1, allowedDurationsMinutes: [30, 60], cancellationFeeMode: "percent", cancellationFeePercent: 0, cancellationFeeFixedMinor: null, cancellationDeadlineMinutes: 0 };
      await wire.request({ method: "POST", path: ui("policies", "/preview"), body: { values } });
      expect(posts.map((p) => (p.body as { payload: { kind: string } }).payload.kind)).toEqual(["booking_rules", "showup", "hold", "shift", "cancellation"]);
      for (const p of posts) {
        const payload = (p.body as { payload: { kind: string; mode?: string } }).payload;
        expect(check(POLICY_SCHEMAS[payload.kind], payload), JSON.stringify(payload)).toBeNull();
      }
      expect(posts[4].body).toMatchObject({ payload: { mode: "none" } });
    });

    it("a stale settings version is a conflict and nothing is published", async () => {
      const { wire, posts } = backend({ pricing: null, policies: POLICIES_FX, schedule: null, types: [] });
      const err = await wire.request({ method: "POST", path: ui("policies", "/versions"), body: { values: { showUpGraceMinutes: 1 }, expectedVersion: 3 }, idempotencyKey: "k" }).catch((e) => e);
      expect(err).toMatchObject({ code: "VERSION_CONFLICT", status: 409 });
      expect(posts).toHaveLength(0);
    });

    it("renames backend field paths in preview errors to the form fields", async () => {
      const { wire } = recorder((r) => {
        if (r.method === "GET") return POLICIES_FX;
        return { affectedBookingIds: [], validationErrors: [{ path: "graceMinutes", message: "too big" }] };
      });
      const r = (await wire.request({ method: "POST", path: ui("policies", "/preview"), body: { values: { showUpGraceMinutes: 999 } } })) as { validationErrors: { path: string }[] };
      expect(r.validationErrors[0].path).toBe("showUpGraceMinutes");
    });

    it("an absent show-up policy reaches the settings form as the default of 10 minutes", async () => {
      const noShowup = { ...POLICIES_FX, current: { ...POLICIES_FX.current, showup: undefined }, versions: POLICIES_FX.versions.filter((x) => (x as { kind?: string }).kind !== "showup") };
      const { wire } = backend({ pricing: null, policies: noShowup, schedule: null, types: [] });
      const doc = (await wire.request({ method: "GET", path: ui("policies") })) as { values: Record<string, unknown> };
      expect(doc.values).not.toHaveProperty("showUpGraceMinutes");
      expect(draftFromValues(doc.values).showUpGraceMinutes).toBe("10");
    });

    it("history folds each kind version into the whole settings document", async () => {
      const { wire } = backend({ pricing: null, policies: POLICIES_FX, schedule: null, types: [] });
      const v = (await wire.request({ method: "GET", path: ui("policies", "/versions") })) as { version: number; values: Record<string, unknown> }[];
      expect(v.map((x) => x.version)).toEqual([4, 3, 2, 1]);
      expect(v[2].values.showUpGraceMinutes).toBe(10);
      expect(v[1].values.showUpGraceMinutes).toBe(15);
      expect(v[3].values).not.toHaveProperty("showUpGraceMinutes");
    });
  });

  describe("schedule (working hours)", () => {
    it("maps weekly rows and exceptions to the hours form", async () => {
      const { wire } = backend({ pricing: null, policies: null, schedule: SCHEDULE_FX, types: [] });
      const doc = (await wire.request({ method: "GET", path: ui("schedule") })) as { version: number; values: Record<string, unknown> };
      expect(doc.version).toBe(1);
      expect(doc.values).toMatchObject({
        monday: { windows: [{ open: "10:00", close: "23:00" }] },
        tuesday: { closed: true },
        friday: { windows: [{ open: "18:00", close: "02:00" }] },
        sunday: { windows: [{ open: "11:00", close: "22:00" }] },
        holidays: [{ date: "2026-08-15", name: "Independence Day" }],
        closures: [{ from: "2026-12-24", to: "2026-12-26", reason: "Renovation" }],
        preservedExceptions: [SCHEDULE_PAYLOAD.exceptions[2]],
      });
    });

    it("publishes a payload that satisfies the backend schema and keeps special hours", async () => {
      const { wire, posts } = backend({ pricing: null, policies: null, schedule: SCHEDULE_FX, types: [] });
      const doc = (await wire.request({ method: "GET", path: ui("schedule") })) as { values: Record<string, unknown> };
      await wire.request({ method: "POST", path: ui("schedule", "/versions"), body: { values: doc.values, expectedVersion: 1, resolution: "flag-for-attention" }, idempotencyKey: "k" });
      const body = posts[0].body as { expectedVersion: number; payload: { weekly: { weekday: number; overnight: boolean }[]; exceptions: unknown[] } };
      expect(check(bodySchema("post", "schedule/versions"), body)).toBeNull();
      expect(check(SCHEDULE_SCHEMA, body.payload)).toBeNull();
      expect(body.expectedVersion).toBe(1);
      expect(body.payload.weekly.map((w) => [w.weekday, w.overnight]).sort()).toEqual([[0, false], [1, false], [5, true]]);
      expect(body.payload.exceptions).toEqual(SCHEDULE_PAYLOAD.exceptions);
    });

    it("maps several windows per weekday both ways and the payload passes the backend schema and overlap rule", async () => {
      const split = { weekly: [...SCHEDULE_PAYLOAD.weekly, { weekday: 1, opensLocal: "05:00", closesLocal: "08:00", overnight: false }], exceptions: [] };
      const { wire, posts } = backend({ pricing: null, policies: null, schedule: { ...SCHEDULE_FX, current: split, currentVersionId: null }, types: [] });
      const doc = (await wire.request({ method: "GET", path: ui("schedule") })) as { values: Record<string, unknown> };
      expect(doc.values.monday).toEqual({ windows: [{ open: "05:00", close: "08:00" }, { open: "10:00", close: "23:00" }] });
      await wire.request({ method: "POST", path: ui("schedule", "/versions"), body: { values: doc.values, expectedVersion: 1, effectiveAt: "2030-01-01T00:00:00.000Z" }, idempotencyKey: "k" });
      const body = posts[0].body as { payload: { weekly: Parameters<typeof overlapProblems>[0] } };
      expect(check(bodySchema("post", "schedule/versions"), posts[0].body)).toBeNull();
      expect(check(SCHEDULE_SCHEMA, body.payload)).toBeNull();
      expect(body.payload.weekly.filter((w) => w.weekday === 1)).toHaveLength(2);
      expect(overlapProblems(body.payload.weekly)).toEqual([]);
    });

    it("the overlap rule mirrors the backend refinement", () => {
      const w = (weekday: number, opensLocal: string, closesLocal: string, overnight = false) => ({ weekday, opensLocal, closesLocal, overnight });
      expect(overlapProblems([w(1, "09:00", "13:00"), w(1, "12:00", "15:00")])).toEqual([1]);
      expect(overlapProblems([w(1, "20:00", "02:00", true), w(2, "01:00", "05:00")])).toEqual([1]);
      expect(overlapProblems([w(0, "22:00", "03:00", true), w(1, "02:00", "04:00")])).toEqual([1]);
      expect(overlapProblems([w(1, "09:00", "13:00"), w(1, "13:00", "15:00")])).toEqual([]);
    });

    it("an unpublished schedule has no version and no publish date", async () => {
      const { wire } = backend({ pricing: null, policies: null, schedule: { latestVersionNo: 0, currentVersionId: null, current: null, versions: [] }, types: [] });
      const doc = (await wire.request({ method: "GET", path: ui("schedule") })) as { version: number; publishedAt: null };
      expect(doc).toMatchObject({ version: 0, publishedAt: null });
    });

    it("a backend conflict keeps its code so the screen offers the reload flow", async () => {
      const { wire } = recorder((r) => {
        if (r.method === "GET") return SCHEDULE_FX;
        throw new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "newer" });
      });
      const err = await wire.request({ method: "POST", path: ui("schedule", "/versions"), body: { values: { monday: { windows: [{ open: "10:00", close: "20:00" }] } }, expectedVersion: 0 }, idempotencyKey: "k" }).catch((e) => e);
      expect(err).toMatchObject({ code: "VERSION_CONFLICT" });
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Operations endpoints with published DTOs: sessions, memberships, audit, customer spend.
// Fixtures are validated against the contract first, so a drifting fixture fails here.
// ---------------------------------------------------------------------------------------------
describe("operations mappers against the published DTOs", () => {
  const at = (h: number) => `2026-03-01T${String(h).padStart(2, "0")}:00:00.000Z`;
  const SESSION = {
    id: ID, state: "completed", version: 2, bookingId: ID, bookingReference: "BMZ-1", customerId: ID, stationId: ID, stationLabel: "Console 1",
    scheduled: { startAt: at(10), endAt: at(12) }, actualArrivalAt: at(10), actualStartAt: at(10), actualEndAt: "2026-03-01T11:30:00.000Z", due: null, createdAt: T, updatedAt: T,
  };
  const MEMBERSHIP = {
    id: ID, version: 3, customerId: ID, planId: ID, planName: "Gold", planVersionId: ID, versionNo: 1, priceMinor: "50000", priceCurrency: "INR", isDefaultPlan: false,
    state: "pending_payment", storedState: "pending_payment", startsAt: T, endsAt: null, renewalConsentId: null, createdAt: T, updatedAt: T,
  };
  const AUDIT = {
    id: ID, orgId: ID, venueId: VENUE, actorUserId: ID, actorLabel: null, action: "booking.shifted", entityType: "booking", entityId: ID, reason: null,
    beforeRedacted: null, afterRedacted: null, correlationId: null, occurredAt: T,
  };

  // Found against the real backend: the UI sends the plan id, the backend sells a plan VERSION (404 "Plan version not found").
  it("sells a membership with the plan's current version id and the published request body", async () => {
    const VERSION = "99999999-2222-4333-8444-555555555555";
    const ID2 = "88888888-2222-4333-8444-555555555555";
    const { wire, calls } = recorder((r) => {
      if (r.method === "GET") return { id: ID2, planVersionId: VERSION, version: 1, name: "Gold" };
      return MEMBERSHIP;
    });
    const out = await wire.request({
      method: "POST", path: ui(`customers/${ID}/memberships`), idempotencyKey: "k",
      body: { planVersionId: ID2, startAt: T, paymentMethod: "cash" },
    });
    expect(calls.find((c) => c.method === "GET")!.path).toBe(`/api/v1/admin/venues/${VENUE}/membership-plans/${ID2}`);
    const sent = calls.find((c) => c.method === "POST")!;
    expect(sent.body).toEqual({ planVersionId: VERSION, startAt: T, paymentMethod: "cash" });
    expect(customerMembershipSchema.parse(out)).toMatchObject({ planName: "Gold" });
  });

  it("maps a session and resolves the customer name from the customer endpoint", async () => {
    expect(check(okSchema("get", "sessions"), { items: [SESSION], nextCursor: null })).toBeNull();
    const { wire, calls } = recorder((r) => (r.path.endsWith("/sessions") ? { items: [SESSION], nextCursor: null } : { id: ID, version: 1, displayName: "Asha" }));
    const page = (await wire.request({ method: "GET", path: ui("sessions"), query: { state: "completed", limit: 20 } })) as { items: unknown[] };
    expect(calls[0].query).toEqual({ status: "completed", limit: 20 });
    expect(sessionRecordSchema.parse(page.items[0])).toMatchObject({ stationName: "Console 1", customerName: "Asha", reservedMinutes: 120, actualMinutes: 90, state: "completed" });
  });

  it("keeps listing sessions when a customer lookup fails and never shows another name", async () => {
    const { wire } = recorder((r) => {
      if (r.path.endsWith("/sessions")) return { items: [{ ...SESSION, state: "live", actualEndAt: null }], nextCursor: "c" };
      throw new ApiError({ status: 404, code: "NOT_FOUND", message: "x" });
    });
    const page = (await wire.request({ method: "GET", path: ui("sessions") })) as { items: unknown[]; nextCursor: string };
    expect(sessionRecordSchema.parse(page.items[0])).toMatchObject({ customerName: "Customer name unavailable", endedAt: null, actualMinutes: null });
    expect(page.nextCursor).toBe("c");
  });

  it("maps membership list, detail and customer memberships (no end date, pending payment, no usage fields)", async () => {
    expect(check(okSchema("get", "memberships"), { items: [{ ...MEMBERSHIP, customerName: "Asha" }], nextCursor: null })).toBeNull();
    expect(check(okSchema("get", "customers/{id}/memberships"), { items: [MEMBERSHIP], nextCursor: null })).toBeNull();
    const detail = { ...MEMBERSHIP, customerName: "Asha", plan: { planId: ID, name: "Gold", planVersionId: ID, versionNo: 1, priceMinor: "50000", validityDays: 30, stackable: false, priority: 1, effectiveAt: T, rules: [] }, benefitUsage: { windows: [], paidMinutesTotal: 0, included: [] }, autopayConsent: { id: ID, customerId: ID, providerMandateId: "m", scope: "s", consentAt: T, revokedAt: null, evidenceRef: "e" } };
    expect(check(okSchema("get", "memberships/{id}"), detail)).toBeNull();
    const { wire, calls } = recorder((r) => (r.path.endsWith(`/memberships/${ID}`) ? detail : { items: [MEMBERSHIP], nextCursor: null }));
    const list = (await wire.request({ method: "GET", path: ui("memberships") })) as { items: unknown[] };
    expect(customerMembershipSchema.parse(list.items[0])).toMatchObject({ status: "pending_payment", endAt: null, autopayConsent: "none", planName: "Gold" });
    const one = customerMembershipSchema.parse(await wire.request({ method: "GET", path: ui("memberships", `/${ID}`) }));
    expect(one.autopayConsent).toBe("granted");
    const mine = (await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/customers/${ID}/memberships` })) as unknown[];
    expect(mine).toHaveLength(1);
    expect(calls.at(-1)!.path).toBe(`/api/v1/admin/venues/${VENUE}/customers/${ID}/memberships`);
  });

  it("renew and cancel renewal send expectedVersion and map the membership response; consent sends the mandate details and reads the membership again", async () => {
    expect(check(bodySchema("post", "memberships/{id}/renew"), { expectedVersion: 3 })).toBeNull();
    expect(check(bodySchema("post", "memberships/{id}/cancel-renewal"), { expectedVersion: 3 })).toBeNull();
    const { wire, calls } = recorder(() => MEMBERSHIP);
    const r = await wire.request({ method: "POST", path: ui("memberships", `/${ID}/renew`), body: { expectedVersion: 3 }, idempotencyKey: "k" });
    expect(customerMembershipSchema.safeParse(r).success).toBe(true);
    expect(calls[0].body).toEqual({ expectedVersion: 3 });
    const consentCalls = () => calls.filter((c) => c.method === "POST" && c.path.endsWith(`/memberships/${ID}/consent`));
    const details = { providerMandateId: "mandate-1", scope: "Renewal of Gold", evidenceRef: "form-77" };
    const granted = await wire.request({ method: "POST", path: ui("memberships", `/${ID}/consent`), body: { granted: true, expectedVersion: 3, acknowledgedPriceMinor: "99900", ...details }, idempotencyKey: "k" });
    expect(customerMembershipSchema.safeParse(granted).success).toBe(true);
    expect(consentCalls()[0].body).toEqual({ ...details, acknowledgedPriceMinor: "99900" });
    await wire.request({ method: "POST", path: ui("memberships", `/${ID}/consent`), body: { granted: false, acknowledgedPriceMinor: "99900", ...details }, idempotencyKey: "k2" });
    expect(consentCalls()[1].body).toEqual({ ...details, revoke: true });
    // Scope, evidence and price are optional: only the mandate id is sent when nothing else is filled in.
    await wire.request({ method: "POST", path: ui("memberships", `/${ID}/consent`), body: { granted: true, providerMandateId: "m2", scope: "", evidenceRef: " " }, idempotencyKey: "k3" });
    expect(consentCalls()[2].body).toEqual({ providerMandateId: "m2" });
    for (const b of consentCalls().map((c) => c.body)) expect(check(bodySchema("post", "memberships/{id}/consent"), b)).toBeNull();
    expect((bodySchema("post", "memberships/{id}/consent") as { required: string[] }).required).toEqual(["providerMandateId"]);
    expect(Object.keys((bodySchema("post", "memberships/{id}/consent") as { properties: object }).properties).sort()).toEqual(["acknowledgedPriceMinor", "evidenceRef", "providerMandateId", "revoke", "scope"]);
  });

  it("reads the consented price from the consent record and the renewal price from the current plan", async () => {
    const detail = { ...MEMBERSHIP, planId: ID, priceCurrency: "INR", autopayConsent: { id: ID, consentedPrice: "99900", planVersionId: ID, revokedAt: null } };
    const { wire } = recorder((r) => (r.path.includes("/membership-plans/") ? { priceMinor: "109900" } : detail));
    const one = customerMembershipSchema.parse(await wire.request({ method: "GET", path: ui("memberships", `/${ID}`) }));
    expect(one.consentedRenewalPrice).toEqual({ amountMinor: "99900", currency: "INR" });
    expect(one.renewalPrice).toEqual({ amountMinor: "109900", currency: "INR" });
  });

  it("maps the audit event and sends the published filters with venue day bounds", async () => {
    expect(check(okSchema("get", "audit"), { items: [AUDIT], nextCursor: null })).toBeNull();
    const { wire, calls } = recorder((r) => (r.path.endsWith("/venues") ? { items: [{ id: VENUE, orgId: ID, name: "Zone", timezone: "Asia/Kolkata", currency: "INR" }], nextCursor: null } : { items: [AUDIT], nextCursor: null }));
    const page = (await wire.request({ method: "GET", path: ui("audit"), query: { entityType: "booking", actor: "bootstrap", action: "booking.shifted", from: "2026-03-01", to: "2026-03-02", limit: 10 } })) as { items: unknown[] };
    const q = calls.find((c) => c.path.endsWith("/audit"))!.query!;
    expect(q).toEqual({ entityType: "booking", actor: "bootstrap", action: "booking.shifted", from: "2026-02-28T18:30:00.000Z", to: "2026-03-02T18:30:00.000Z", limit: 10 });
    const names = (spec.paths[`/api/v1/admin/venues/{venueId}/audit`].get as unknown as { parameters: { name: string }[] }).parameters.map((p) => p.name);
    for (const k of Object.keys(q)) expect(names).toContain(k);
    expect(auditEntrySchema.parse(page.items[0])).toMatchObject({ actor: ID, entityId: ID, correlationId: "", at: T });
  });

  it("customers carry total spend and booking count from the contract", async () => {
    const dto = { id: ID, version: 1, displayName: "Asha", phone: "+911234567890", totalSpend: { amountMinor: "150000", currency: "INR" }, bookingCount: 4, archivedAt: null, createdAt: T, updatedAt: T };
    expect(valid(okSchema("get", "customers/{id}"), dto).errors).toBeNull();
    const { wire } = recorder((r) => (r.query?.status === "archived" ? { items: [], nextCursor: null } : dto));
    const c = resourceSchemas.customers.parse(await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/customers/${ID}` }));
    expect(c).toMatchObject({ totalSpend: { amountMinor: "150000", currency: "INR" }, bookingCount: 4 });
  });
});
