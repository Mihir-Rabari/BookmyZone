import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { ApiError } from "../errors";
import { configDocSchema, configPreviewSchema, resourceSchemas, sessionSchema, loginResultSchema } from "../schemas";
import type { Transport, TransportRequest } from "../transport";
import { createWireTransport, toWireBody, WIRE_KINDS, type WireKind } from "./index";

type Op = { requestBody?: { content: { "application/json": { schema: object } } }; responses: Record<string, { content?: { "application/json": { schema: object } } }> };
const spec = JSON.parse(readFileSync(resolve(__dirname, "../../../../contracts/openapi.json"), "utf8")) as { paths: Record<string, Record<string, Op>> };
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
  const fn = ajv.compile(schema);
  const ok = fn(v);
  return { ok, errors: fn.errors };
};

/** Fixtures shaped like the published DTOs. */
const WIRE: Record<WireKind, Record<string, unknown>> = {
  "station-types": { id: ID, version: 1, name: "Console lounge", description: "d", active: true, createdAt: T, updatedAt: T },
  stations: { id: ID, version: 1, label: "Console 1", typeId: ID, maxPlayers: 4, active: true, createdAt: T, updatedAt: T },
  games: { id: ID, version: 1, name: "Kart", pricingMode: "free", compatibleStationIds: [ID], active: true, createdAt: T, updatedAt: T },
  accessories: { id: ID, version: 1, name: "Wheel", pricingMode: "addon", totalQty: 3, compatibleStationIds: [], active: true, createdAt: T, updatedAt: T },
  assets: { id: ID, version: 1, name: "TV", categoryId: ID, condition: "good", serial: "S1", warrantyEnd: "2027-01-01", status: "in_service", createdAt: T, updatedAt: T },
  "asset-categories": { id: ID, version: 1, name: "Displays", active: true, createdAt: T, updatedAt: T },
  customers: { id: ID, version: 1, displayName: "Asha", phone: "+911234567890", email: "a@example.test", notes: "n", createdAt: T, updatedAt: T },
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
    expect(post.body).toMatchObject({ name: "Kart", compatibleStationIds: [ID], pricingMode: "free", active: true });
    expect(valid(bodySchema("post", "games"), post.body).errors).toBeNull();
    expect(post.idempotencyKey).toBe("k");
  });

  it("composes Better Auth session, /me and /venues into the UI session", async () => {
    const { wire } = recorder((r) => {
      if (r.path === "/api/auth/get-session") return { session: {}, user: { id: "u1", name: "Asha", email: "a@example.test" } };
      if (r.path.endsWith("/me")) return { userId: "u1", email: "a@example.test", mfaVerified: true, grants: [{ orgId: ID, venueId: null, role: "org_admin", permissions: [] }] };
      return { items: [{ id: VENUE, orgId: ID, name: "Zone", timezone: "Asia/Kolkata", currency: "INR" }], nextCursor: null };
    });
    const s = await wire.request({ method: "GET", path: "/api/auth/get-session" });
    expect(sessionSchema.parse(s)).toMatchObject({ user: { role: "owner" }, mfaVerified: true, venues: [{ id: VENUE }] });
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
      await sessionWith([{ orgId: ID, venueId: A, role: "venue_admin", permissions: [] }, { orgId: ID, venueId: B, role: "staff", permissions: [] }], [A, B]),
    );
    expect(s.venueRoles).toEqual({ [A]: "manager", [B]: "operator" });
    expect(s.user.role).toBe("operator");
  });

  it("applies organization wide grants to every venue", async () => {
    const A = "aaaaaaaa-1111-4222-8333-444455556666";
    const B = "bbbbbbbb-1111-4222-8333-444455556666";
    const s = sessionSchema.parse(
      await sessionWith([{ orgId: ID, venueId: null, role: "staff", permissions: [] }, { orgId: ID, venueId: B, role: "venue_admin", permissions: [] }], [A, B]),
    );
    expect(s.venueRoles).toEqual({ [A]: "operator", [B]: "manager" });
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

  it("only adds the /admin prefix to other API paths", async () => {
    const { wire, calls } = recorder(() => ({ items: [], nextCursor: null }));
    await wire.request({ method: "GET", path: `/api/v1/venues/${VENUE}/audit`, query: { limit: 10 } });
    expect(calls[0].path).toBe(`/api/v1/admin/venues/${VENUE}/audit`);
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
  booking_rules: strict({ kind: { const: "booking_rules" }, slotIntervalMinutes: int(5, 120), leadTimeMinutes: int(0, 1440), horizonDays: int(1, 365) }, ["kind"]),
  showup: strict({ kind: { const: "showup" }, graceMinutes: int(0, 240) }, ["kind"]),
  hold: strict({ kind: { const: "hold" }, holdMinutes: int(1, 60) }, ["kind"]),
  shift: strict({ kind: { const: "shift" }, searchHorizonHours: int(1, 168) }, ["kind"]),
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

const TYPE_A = "aaaaaaaa-1111-4222-8333-444455556666";
const TYPE_B = "bbbbbbbb-1111-4222-8333-444455556666";
const GAME = "cccccccc-1111-4222-8333-444455556666";
const ROW = (n: number, extra: Record<string, unknown> = {}) => ({ id: `0000000${n}-1111-4222-8333-444455556666`, orgId: ID, venueId: VENUE, versionNo: n, effectiveAt: T, actorUserId: ID, createdAt: `2026-01-0${n}T00:00:00.000Z`, ...extra });
const line = (targetKind: string, targetId: string, durationMinutes: number, amountMinor: string, mode = "base", playerCount: number | null = null) => ({ targetKind, targetId, playerCount, durationMinutes, amountMinor, mode });

interface Fixtures { pricing: unknown; policies: unknown; schedule: unknown; types: string[] }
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
    shift: { kind: "shift", searchHorizonHours: 72 },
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
      const publishBody = { expectedVersion: 0, payload: {}, resolution: { acknowledgeExistingBookings: true, note: "n" } };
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
      expect(doc).toMatchObject({ version: 2, publishedAt: ROW(2).createdAt, unsupported: ["playerSurcharges"] });
      expect(doc.values).toMatchObject({ ratePerHourMinor: 20000, currency: "INR", durationTariffs: [{ minutes: 30, priceMinor: 12000 }], playerSurcharges: [], preservedLines: [line("game", GAME, 60, "5000", "addon")] });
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

    it("preview reports what the contract cannot express instead of dropping it", async () => {
      const { wire, posts } = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A, TYPE_B] });
      const r = (await wire.request({
        method: "POST",
        path: ui("pricing", "/preview"),
        body: { values: { ratePerHourMinor: 1, currency: "USD", durationTariffs: [], playerSurcharges: [{ players: 3, extraPerHourMinor: 5000 }] } },
      })) as { validationErrors: { path: string }[] };
      expect(r.validationErrors.map((e) => e.path).sort()).toEqual(["currency", "playerSurcharges"]);
      expect(posts).toHaveLength(0);
    });

    it("preview sends the payload wrapper the backend reads", async () => {
      const { wire, posts } = backend({ pricing: PRICING_FX, policies: null, schedule: null, types: [TYPE_A] });
      await wire.request({ method: "POST", path: ui("pricing", "/preview"), body: { values: { ratePerHourMinor: 100, currency: "INR", durationTariffs: [], playerSurcharges: [] } } });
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
    it("maps the five policy kinds to the settings form and marks what is unsupported", async () => {
      const { wire } = backend({ pricing: null, policies: POLICIES_FX, schedule: null, types: [] });
      const doc = (await wire.request({ method: "GET", path: ui("policies") })) as { version: number; unsupported: string[]; values: Record<string, unknown> };
      expect(doc.version).toBe(4);
      expect(doc.unsupported).toEqual(["shiftAllowance", "allowedDurationsMinutes"]);
      expect(doc.values).toEqual({
        gridMinutes: 15, bookingHorizonDays: 60, bookingLeadTimeMinutes: 10, showUpGraceMinutes: 15, holdMinutes: 10, shiftSearchHorizonHours: 72,
        cancellationFeeMode: "percent", cancellationFeePercent: 20, cancellationFeeFixedMinor: null, cancellationFreeUntilMinutesBefore: 60,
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
      const values = { gridMinutes: 30, bookingHorizonDays: 90, bookingLeadTimeMinutes: 0, showUpGraceMinutes: 5, holdMinutes: 12, shiftSearchHorizonHours: 24, cancellationFeeMode: "percent", cancellationFeePercent: 0, cancellationFeeFixedMinor: null, cancellationFreeUntilMinutesBefore: 0 };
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
        monday: { open: "10:00", close: "23:00" },
        tuesday: { closed: true },
        friday: { open: "18:00", close: "02:00" },
        sunday: { open: "11:00", close: "22:00" },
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

    it("refuses to show several windows on one day", async () => {
      const multi = { ...SCHEDULE_FX, current: { weekly: [...SCHEDULE_PAYLOAD.weekly, { weekday: 1, opensLocal: "05:00", closesLocal: "08:00", overnight: false }], exceptions: [] }, currentVersionId: null };
      const { wire } = backend({ pricing: null, policies: null, schedule: multi, types: [] });
      await expect(wire.request({ method: "GET", path: ui("schedule") })).rejects.toMatchObject({ code: "CONFIG_UNSUPPORTED" });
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
      const err = await wire.request({ method: "POST", path: ui("schedule", "/versions"), body: { values: { monday: { open: "10:00", close: "20:00" } }, expectedVersion: 0 }, idempotencyKey: "k" }).catch((e) => e);
      expect(err).toMatchObject({ code: "VERSION_CONFLICT" });
    });
  });
});
