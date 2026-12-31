/**
 * Routes of the wire adapter for the bookings, floor, finance and program endpoints. Each route calls
 * the published endpoint and maps the DTO with the pure mappers in ./bookings, ./finance and ./programs.
 * `handle` answers `NOT_HANDLED` for every other path so the caller can continue.
 */
import { ApiError } from "../errors";
import { formatMoney } from "@/lib/formatting";
import type { Transport, TransportRequest } from "../transport";
import {
  attentionActionToWire, attentionResolveToUi, attentionToUi, availabilityToUi, bookingActionToUi, bookingCreateToUi, bookingDetailToUi, bookingQuery, bookingToUi,
  calendarQuery, calendarToUi, cancelPreviewToUi, emptyLookups, freeStationsToUi, isObj, liveFloorToUi, quoteToUi, quoteToWire, sessionCompleteToUi, shiftSearchToUi, str, type Json, type Lookups,
} from "./bookings";
import {
  backupsStatusToUi, closingPreviewToUi, closingResultToUi, exportDownloadToUi, exportToUi, expenseToUi, expenseToWire, jobsStatusToUi, ledgerEntryToUi, paymentOrderToUi,
  EXPORT_WIRE, paymentToUi, REPORT_WIRE, refundedTotals, refundToUi, reportToUi, rewardsToUi,
} from "./finance";
import { loyaltyToUi, loyaltyToWire, planPreviewToUi, planToUi, planToWire } from "./programs";

export const NOT_HANDLED = Symbol("not handled");
const WIRE = "/api/v1/admin";
const PATH = /^\/api\/v1\/venues\/([^/]+)\/(.+)$/;
type Page = { items: Json[]; nextCursor: string | null };

export function createDomainRoutes(inner: Transport) {
  const get = (path: string, query?: TransportRequest["query"]) => inner.request({ method: "GET", path: `${WIRE}${path}`, query });
  const send = (req: TransportRequest, path: string, body?: unknown) => inner.request({ ...req, path: `${WIRE}${path}`, ...(body === undefined ? {} : { body }) });

  async function all(path: string, query: Record<string, string | number> = {}): Promise<Json[]> {
    const items: Json[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = (await get(path, { ...query, limit: 100, cursor })) as Page;
      items.push(...page.items);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return items;
  }

  async function currency(venue: string): Promise<string> {
    const page = (await get("/venues")) as { items?: Json[] };
    const v = (page.items ?? []).find((x) => x.id === venue);
    if (!v || typeof v.currency !== "string") throw new ApiError({ status: 502, code: "CONTRACT_MISMATCH", message: "The venue list has no currency for this venue" });
    return v.currency;
  }

  /** Catalog names. A failed lookup leaves the id unmapped and the mapper shows an explicit "unavailable" text. */
  async function lookups(venue: string, customerIds: Iterable<string>, withGames = true): Promise<Lookups> {
    const L = emptyLookups();
    const safe = async <T,>(f: () => Promise<T>): Promise<T | null> => {
      try {
        return await f();
      } catch {
        // Retry once so transient cold-start glitches do not replace names with "unavailable".
        try {
          return await f();
        } catch {
          return null;
        }
      }
    };
    const [stations, types, games, accessories] = await Promise.all([
      safe(() => all(`/venues/${venue}/stations`, { status: "all" })),
      safe(() => all(`/venues/${venue}/station-types`, { status: "all" })),
      withGames ? safe(() => all(`/venues/${venue}/games`, { status: "all" })) : Promise.resolve(null),
      safe(() => all(`/venues/${venue}/accessories`, { status: "all" })),
    ]);
    for (const s of stations ?? []) L.stations.set(str(s.id), { label: str(s.label), typeId: typeof s.typeId === "string" ? s.typeId : null });
    for (const t of types ?? []) L.stationTypes.set(str(t.id), str(t.name));
    for (const g of games ?? []) L.games.set(str(g.id), str(g.name));
    for (const a of accessories ?? []) L.accessories?.set(str(a.id), str(a.name));
    await Promise.all(
      [...new Set(customerIds)].filter(Boolean).map(async (id) => {
        const c = await safe(() => get(`/venues/${venue}/customers/${id}`) as Promise<Json>);
        if (c && typeof c.displayName === "string") L.customers.set(id, c.displayName);
      }),
    );
    return L;
  }

  const customerIdsOf = (bookings: Json[]) => bookings.map((b) => str(b.customerId));

  async function bookingsById(venue: string, ids: Iterable<string>): Promise<Map<string, Json>> {
    const m = new Map<string, Json>();
    await Promise.all(
      [...new Set(ids)].filter(Boolean).map(async (id) => {
        try {
          m.set(id, (await get(`/venues/${venue}/bookings/${id}`)) as Json);
        } catch {
          /* the linked booking stays unknown; the mapper says so */
        }
      }),
    );
    return m;
  }

  async function refundedFor(venue: string): Promise<ReturnType<typeof refundedTotals>> {
    const pages: Json[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const page = (await get(`/venues/${venue}/refunds`, { limit: 100, cursor })) as Page;
      pages.push(...page.items);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return refundedTotals(pages);
  }

  const archivedIds = async (venue: string, kind: string) => new Set((await all(`/venues/${venue}/${kind}`, { status: "archived" })).map((i) => str(i.id)));
  const withoutKeys = (q: TransportRequest["query"], drop: string[]) => Object.fromEntries(Object.entries(q ?? {}).filter(([k, v]) => !drop.includes(k) && v !== undefined && v !== ""));
  const asBooking = (w: unknown): Json => (isObj(w) && isObj(w.booking) ? w : { booking: w });
  const invalid = (problems: { path: string; message: string }[]) => {
    const fieldErrors: Record<string, string[]> = {};
    for (const p of problems) (fieldErrors[p.path] ??= []).push(p.message);
    return new ApiError({ status: 422, code: "INVALID_INPUT", message: "The request is invalid", fieldErrors });
  };

  async function handle(req: TransportRequest): Promise<unknown> {
    const m = PATH.exec(req.path);
    if (!m) return NOT_HANDLED;
    const [, venue, rest] = m;
    const seg = rest.split("/");
    const v = `/venues/${venue}`;
    const body = isObj(req.body) ? req.body : {};

    // ---- bookings ----
    if (seg[0] === "bookings") {
      if (req.method === "GET" && seg.length === 1) {
        const page = (await send({ ...req, query: bookingQuery(req.query) }, `${v}/bookings`)) as Page;
        const L = await lookups(venue, customerIdsOf(page.items));
        return { items: page.items.map((b) => bookingToUi(b, L)), nextCursor: page.nextCursor ?? null };
      }
      if (req.method === "POST" && seg.length === 1) {
        const w = (await send(req, `${v}/bookings`)) as Json;
        const L = await lookups(venue, [str((w.booking as Json).customerId)]);
        return bookingCreateToUi(w, L);
      }
      if (req.method === "GET" && seg.length === 2) {
        const w = (await send(req, `${v}/bookings/${seg[1]}`)) as Json;
        return bookingDetailToUi(w, await lookups(venue, [str(w.customerId)]));
      }
      const action = seg[2];
      if (req.method === "POST" && seg.length === 3) {
        const path = `${v}/bookings/${seg[1]}/${action}`;
        if (action === "shift-search") return shiftSearchToUi((await send(req, path)) as Json);
        if (action === "cancel-preview") return cancelPreviewToUi((await send(req, path)) as Json);
        if (["check-in", "adjust-arrival", "shift", "cancel", "no-show", "confirm-payment"].includes(action)) {
          // An empty optional note (check-in) must be left out: the backend rejects `reason: ""` (min length 1).
          const clean: Json = { ...body };
          if (typeof clean.reason === "string" && clean.reason.trim() === "") delete clean.reason;
          if (typeof clean.note === "string" && clean.note.trim() === "") delete clean.note;
          if (typeof clean.utr === "string" && clean.utr.trim() === "") delete clean.utr; // the UTR is optional for staff
          if (typeof clean.code === "string" && clean.code.trim() === "") delete clean.code;
          const w = asBooking(await send(req, path, clean));
          return bookingActionToUi(w, await lookups(venue, [str((w.booking as Json).customerId)]));
        }
      }
    }

    // ---- sessions complete ----
    if (seg[0] === "sessions" && seg[2] === "complete" && req.method === "POST") {
      const w = (await send(req, `${v}/sessions/${seg[1]}/complete`)) as Json;
      return sessionCompleteToUi(w, await lookups(venue, [str((w.booking as Json).customerId)], false));
    }

    // ---- attention ----
    if (seg[0] === "attention") {
      if (req.method === "GET" && seg.length === 1) {
        const page = (await send(req, `${v}/attention`)) as Page;
        const bookings = await bookingsById(venue, page.items.map((c) => str(c.bookingId)));
        const L = await lookups(venue, customerIdsOf([...bookings.values()]), false);
        // Membership cases name their customer through the membership.
        const memberCustomer = new Map<string, string>();
        await Promise.all(
          page.items.filter((c) => typeof c.membershipId === "string" && !c.bookingId).map(async (c) => {
            try {
              const m = (await get(`${v}/memberships/${str(c.membershipId)}`)) as Json;
              const cust = (await get(`${v}/customers/${str(m.customerId)}`)) as Json;
              if (typeof cust.displayName === "string") memberCustomer.set(str(c.id), cust.displayName);
            } catch {
              /* the case then shows no customer name */
            }
          }),
        );
        return { items: page.items.map((c) => attentionToUi(c, bookings.get(str(c.bookingId)), L, memberCustomer.get(str(c.id)))), nextCursor: page.nextCursor ?? null };
      }
      if (req.method === "POST" && seg[2] === "resolve") {
        const open = (await all(`${v}/attention`, {})).find((c) => c.id === seg[1]);
        const bookingId = open ? str(open.bookingId) : "";
        const booking = bookingId ? (await bookingsById(venue, [bookingId])).get(bookingId) : undefined;
        const payload = isObj(body.actionPayload) ? body.actionPayload : {};
        const wireBody: Json = { ...body, action: attentionActionToWire(str(body.action)) };
        if (booking && wireBody.action !== "wait") wireBody.actionPayload = { ...payload, bookingVersion: booking.version };
        const w = (await send(req, `${v}/attention/${seg[1]}/resolve`, wireBody)) as Json;
        const entity = isObj(w.entity) && isObj(w.entity.booking) ? w.entity.booking : booking;
        const b = entity ?? booking;
        return attentionResolveToUi(w, b, await lookups(venue, b ? [str(b.customerId)] : [], false));
      }
    }

    // ---- live floor, calendar ----
    if (rest === "live-floor" && req.method === "GET") {
      const w = (await send({ ...req, query: withoutKeys(req.query, []) }, `${v}/live-floor`)) as Json;
      const ids: string[] = [];
      for (const s of (Array.isArray(w.stations) ? w.stations : []) as Json[]) {
        for (const a of [s.allocation, s.next]) if (isObj(a) && typeof a.bookingId === "string") ids.push(a.bookingId);
      }
      const bookings = await bookingsById(venue, ids);
      return liveFloorToUi(w, bookings, await lookups(venue, customerIdsOf([...bookings.values()]), true));
    }
    if (rest === "calendar" && req.method === "GET") {
      const q = calendarQuery(req.query?.types, req.query?.stationIds);
      if (!q.types) return { events: [] };
      const w = (await send({ ...req, query: { from: req.query?.from, to: req.query?.to, types: q.types, stationIds: q.stationIds } }, `${v}/calendar`)) as Json;
      return calendarToUi(w, await lookups(venue, [], false));
    }

    // ---- free stations (before the generic station routes) ----
    if (rest === "stations/free-search" && req.method === "POST") return freeStationsToUi((await send(req, `${v}/stations/free-search`)) as Json);

    // ---- availability and quotes ----
    if (rest === "availability/search" && req.method === "POST") return availabilityToUi((await send(req, `${v}/availability/search`)) as Json);
    if (rest === "quotes" && req.method === "POST") {
      const [w, cur] = await Promise.all([send(req, `${v}/quotes`, quoteToWire(body)), currency(venue)]);
      return quoteToUi(w as Json, cur);
    }

    // ---- payments, refunds ----
    if (rest === "payments" && req.method === "GET") {
      const status = req.query?.status;
      const [page, refunded] = await Promise.all([send({ ...req, query: withoutKeys(req.query, ["status"]) }, `${v}/payments`) as Promise<Page>, refundedFor(venue)]);
      let items = page.items.map((p) => paymentToUi(p, refunded));
      if (typeof status === "string" && status) items = items.filter((p) => p.status === status);
      return { items, nextCursor: page.nextCursor ?? null };
    }
    if (rest === "payments/orders" && req.method === "POST") return paymentOrderToUi((await send(req, `${v}/payments/orders`)) as Json);
    if (seg[0] === "payments" && seg[2] === "verify" && req.method === "POST") {
      const w = (await send(req, `${v}/payments/${seg[1]}/verify`)) as Json;
      return paymentToUi(w.payment as Json, await refundedFor(venue));
    }
    if (seg[0] === "payments" && seg[2] === "refunds" && req.method === "POST") {
      // U-11: this route is the refund override. The server requires step-up and a reason and audits it with source admin_override.
      return refundToUi((await send(req, `${v}/payments/${seg[1]}/refunds`)) as Json);
    }
    if (rest === "refunds" && req.method === "GET") {
      const status = req.query?.status;
      const page = (await send({ ...req, query: withoutKeys(req.query, ["status"]) }, `${v}/refunds`)) as Page;
      let items = page.items.map(refundToUi);
      if (typeof status === "string" && status) items = items.filter((r) => r.status === status);
      return { items, nextCursor: page.nextCursor ?? null };
    }

    // ---- expenses (no archive or reversal endpoint exists) ----
    if (seg[0] === "expenses") {
      if (req.method === "GET" && seg.length === 1) {
        if (req.query?.status === "archived") return { items: [], nextCursor: null };
        const page = (await send({ ...req, query: withoutKeys(req.query, ["status"]) }, `${v}/expenses`)) as Page;
        return { items: page.items.map(expenseToUi), nextCursor: page.nextCursor ?? null };
      }
      if (req.method === "GET") return expenseToUi((await send(req, `${v}/expenses/${seg[1]}`)) as Json);
      if (req.method === "POST" && seg.length === 1) return expenseToUi((await send(req, `${v}/expenses`, expenseToWire(body, await currency(venue)))) as Json);
      if (req.method === "PATCH" && seg.length === 2) return expenseToUi((await send(req, `${v}/expenses/${seg[1]}`, expenseToWire(body, await currency(venue)))) as Json);
      if (seg[2] === "archive" || seg[2] === "restore") {
        throw new ApiError({ status: 501, code: "NOT_AVAILABLE", message: "The backend has no expense reversal endpoint. Nothing was changed." });
      }
    }

    // ---- daily closing, reports, exports ----
    if (seg[0] === "daily-closing") {
      if (req.method === "GET" && seg[2] === "preview") return closingPreviewToUi((await send(req, `${v}/daily-closing/${seg[1]}/preview`)) as Json);
      if (req.method === "POST" && seg.length === 2) return closingResultToUi((await send(req, `${v}/daily-closing/${seg[1]}`)) as Json);
    }
    if (rest === "reports" && req.method === "GET") {
      const uiType = str(req.query?.type);
      const wireType = REPORT_WIRE[uiType];
      if (!wireType) throw invalid([{ path: "type", message: "This report is not available from the backend" }]);
      return reportToUi((await send({ ...req, query: { ...req.query, type: wireType } }, `${v}/reports`)) as Json, uiType);
    }
    if (seg[0] === "exports") {
      if (req.method === "POST" && seg.length === 1) {
        const wireType = EXPORT_WIRE[str(body.type)];
        if (!wireType) throw invalid([{ path: "type", message: "This export is not available from the backend" }]);
        return exportToUi((await send(req, `${v}/exports`, { ...body, type: wireType })) as Json);
      }
      if (req.method === "GET" && seg.length === 2) return exportToUi((await send(req, `${v}/exports/${seg[1]}`)) as Json);
      if (req.method === "GET" && seg[2] === "download") return exportDownloadToUi((await send(req, `${v}/exports/${seg[1]}/download`)) as Json);
    }

    // ---- customer rewards and ledger, ops status ----
    if (seg[0] === "customers" && seg[2] === "rewards" && seg.length === 3 && req.method === "GET") return rewardsToUi((await send(req, `${v}/customers/${seg[1]}/rewards`)) as Json);
    if (seg[0] === "customers" && seg[2] === "ledger" && req.method === "GET") {
      const page = (await send(req, `${v}/customers/${seg[1]}/ledger`)) as Page;
      return { items: page.items.map(ledgerEntryToUi), nextCursor: page.nextCursor ?? null };
    }
    if (rest === "jobs/status" && req.method === "GET") return jobsStatusToUi((await send(req, `${v}/jobs/status`)) as Json);
    if (rest === "backups/status" && req.method === "GET") return backupsStatusToUi((await send(req, `${v}/backups/status`)) as Json);

    // ---- membership plans ----
    if (seg[0] === "membership-plans") {
      const cur = await currency(venue);
      if (req.method === "GET" && seg.length === 1) {
        const status = req.query?.status === "active" || req.query?.status === "archived" ? req.query.status : "all";
        const page = (await send({ ...req, query: { ...req.query, status } }, `${v}/membership-plans`)) as Page;
        const archived = status === "all" ? await archivedIds(venue, "membership-plans") : new Set<string>();
        return { items: page.items.map((p) => planToUi(p, cur, status === "archived" || archived.has(str(p.id)))), nextCursor: page.nextCursor ?? null };
      }
      if (req.method === "GET" && seg.length === 2) {
        const w = (await send(req, `${v}/membership-plans/${seg[1]}`)) as Json;
        return planToUi(w, cur, (await archivedIds(venue, "membership-plans")).has(str(w.id)));
      }
      if ((req.method === "POST" || req.method === "PATCH") && seg.length <= 2) {
        const { body: wire, problems } = planToWire(body);
        if (problems.length) throw invalid(problems);
        return planToUi((await send(req, `${v}/membership-plans${seg[1] ? `/${seg[1]}` : ""}`, wire)) as Json, cur, false);
      }
      if (req.method === "POST" && (seg[2] === "archive" || seg[2] === "restore")) {
        const w = (await send(req, `${v}/membership-plans/${seg[1]}/${seg[2]}`, { expectedVersion: body.expectedVersion })) as Json;
        return planToUi(w, cur, seg[2] === "archive");
      }
      if (req.method === "POST" && seg[2] === "preview") {
        // The backend evaluates a concrete booking: station, players, start and duration are all required, and the
        // schema is strict (no stationTypeId; the station implies it).
        const c = isObj(body.bookingContext) ? body.bookingContext : {};
        const problems: { path: string; message: string }[] = [];
        if (typeof c.stationId !== "string" || !c.stationId) problems.push({ path: "stationId", message: "Choose a station" });
        if (typeof c.startAt !== "string" || !c.startAt) problems.push({ path: "startAt", message: "Enter the start of the booking" });
        if (!Number.isInteger(c.durationMinutes) || Number(c.durationMinutes) < 1) problems.push({ path: "durationMinutes", message: "Enter the duration in minutes" });
        if (!Number.isInteger(c.players) || Number(c.players) < 1) problems.push({ path: "players", message: "Enter the exact player count, 1 or more" });
        if (problems.length) throw invalid(problems);
        const bookingContext: Json = { stationId: c.stationId, players: c.players, startAt: c.startAt, durationMinutes: c.durationMinutes };
        if (typeof c.gameId === "string") bookingContext.gameId = c.gameId;
        if (typeof c.accessoryId === "string") bookingContext.accessoryId = c.accessoryId;
        const w = (await send(req, `${v}/membership-plans/${seg[1]}/preview`, { bookingContext })) as Json;
        return planPreviewToUi(w, (money) => formatMoney(money as { amountMinor: string; currency: string }));
      }
    }

    // ---- loyalty programs ----
    if (seg[0] === "loyalty-programs") {
      if (req.method === "GET" && seg.length === 1) {
        const status = req.query?.status === "active" || req.query?.status === "archived" ? req.query.status : "all";
        const page = (await send({ ...req, query: { ...req.query, status } }, `${v}/loyalty-programs`)) as Page;
        const archived = status === "all" ? await archivedIds(venue, "loyalty-programs") : new Set<string>();
        return { items: page.items.map((p) => loyaltyToUi(p, status === "archived" || archived.has(str(p.id)))), nextCursor: page.nextCursor ?? null };
      }
      if (req.method === "GET" && seg.length === 2) {
        const w = (await send(req, `${v}/loyalty-programs/${seg[1]}`)) as Json;
        return loyaltyToUi(w, (await archivedIds(venue, "loyalty-programs")).has(str(w.id)));
      }
      if (req.method === "POST" && seg.length === 1) return loyaltyToUi((await send(req, `${v}/loyalty-programs`, loyaltyToWire(body))) as Json, false);
      if (req.method === "PATCH" && seg.length === 2) {
        const current = (await get(`${v}/loyalty-programs/${seg[1]}`)) as Json;
        return loyaltyToUi((await send(req, `${v}/loyalty-programs/${seg[1]}`, loyaltyToWire(body, isObj(current.coverage) ? current.coverage : {}))) as Json, false);
      }
      if (req.method === "POST" && (seg[2] === "archive" || seg[2] === "restore")) {
        const w = (await send(req, `${v}/loyalty-programs/${seg[1]}/${seg[2]}`, { expectedVersion: body.expectedVersion })) as Json;
        return loyaltyToUi(w, seg[2] === "archive");
      }
    }

    return NOT_HANDLED;
  }

  return { handle };
}
