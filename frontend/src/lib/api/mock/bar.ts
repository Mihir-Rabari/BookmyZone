/**
 * Mock of the admin bar routes. They mirror backend/src/modules/bookings/bar.service.ts: same paths, same response shapes (money as
 * { amountMinor, currency }), same rules (live session to order, stock taken on order and returned on cancel, tab settled in part or full).
 */
import { ApiError } from "../errors";
import type * as S from "../schemas";
import type { BarItem, BarOrder, BarPayment, BarTab } from "../bar";
import { money } from "@/lib/formatting";

interface Ctx { params: Record<string, string>; query: Record<string, string>; body: Record<string, unknown> }
type Handler = (c: Ctx) => unknown;

interface Deps {
  now: () => Date;
  nextId: (prefix: string) => string;
  bookings: () => S.Booking[];
  route: (method: string, path: string, handler: Handler) => void;
}

const fail = (status: number, code: string, message: string, fieldErrors?: Record<string, string[]>) =>
  new ApiError({ status, code, message, fieldErrors, correlationId: `mock-${Math.random().toString(36).slice(2, 10)}` });

const minor = (v: unknown, field: string): number => {
  if (typeof v !== "string" || !/^\d{1,12}$/.test(v)) throw fail(400, "INVALID_INPUT", "Invalid input", { [field]: ["Enter an amount in minor units"] });
  return Number(v);
};

export function registerBarRoutes({ now, nextId, bookings, route }: Deps): void {
  const A = "/api/v1/admin/venues/:venueId";
  const cur = "INR";
  type Item = BarItem & { deleted: boolean };
  const items: Item[] = [
    { id: "bar-item-1", version: 1, name: "Cold coffee", price: money(12000, cur), stockQty: 20, active: true, deleted: false },
    { id: "bar-item-2", version: 1, name: "Water bottle", price: money(2000, cur), stockQty: 40, active: true, deleted: false },
    { id: "bar-item-3", version: 1, name: "Nachos", price: money(15000, cur), stockQty: 0, active: true, deleted: false },
  ];
  const orders: BarOrder[] = [];
  const payments = new Map<string, BarPayment[]>();

  const pub = (i: Item): BarItem => ({ id: i.id, version: i.version, name: i.name, price: i.price, stockQty: i.stockQty, active: i.active });
  const findItem = (id: string) => items.find((i) => i.id === id) ?? (() => { throw fail(404, "NOT_FOUND", "Bar item not found"); })();
  const findOrder = (id: string) => orders.find((o) => o.id === id) ?? (() => { throw fail(404, "NOT_FOUND", "Bar order not found"); })();
  const findBooking = (id: string) => bookings().find((b) => b.id === id) ?? (() => { throw fail(404, "NOT_FOUND", "Booking not found"); })();
  const dupName = (name: string, except?: string) => {
    if (items.some((i) => i.id !== except && i.name.toLowerCase() === name.toLowerCase())) throw fail(400, "INVALID_INPUT", "An item with this name already exists", { name: ["already exists"] });
  };
  const version = (entity: { version: number }, body: Ctx["body"]) => {
    if (typeof body.expectedVersion !== "number") throw fail(400, "INVALID_INPUT", "expectedVersion is required", { expectedVersion: ["Required"] });
    if (body.expectedVersion !== entity.version) throw fail(409, "VERSION_CONFLICT", "The record was changed by someone else");
  };
  const name = (v: unknown): string => {
    if (typeof v !== "string" || v.trim() === "" || v.trim().length > 80) throw fail(400, "INVALID_INPUT", "Invalid input", { name: ["Enter a name of up to 80 characters"] });
    return v.trim();
  };
  const totals = (bookingId: string) => {
    const ordered = orders.filter((o) => o.bookingId === bookingId && o.state !== "cancelled").reduce((s, o) => s + Number(o.total.amountMinor), 0);
    const paid = (payments.get(bookingId) ?? []).reduce((s, p) => s + Number(p.amount.amountMinor), 0);
    return { ordered, paid, due: Math.max(0, ordered - paid) };
  };
  const tab = (bookingId: string): BarTab => {
    const t = totals(bookingId);
    return { bookingId, ordered: money(t.ordered, cur), paid: money(t.paid, cur), due: money(t.due, cur), orders: orders.filter((o) => o.bookingId === bookingId), payments: payments.get(bookingId) ?? [] };
  };

  route("GET", `${A}/bar/items`, (c) => ({ items: items.filter((i) => (c.query.status === "archived" ? i.deleted : c.query.status === "all" ? true : !i.deleted)).sort((a, b) => a.name.localeCompare(b.name)).map(pub) }));
  route("POST", `${A}/bar/items`, (c) => {
    const n = name(c.body.name);
    dupName(n);
    const stockQty = c.body.stockQty === undefined ? 0 : Number(c.body.stockQty);
    if (!Number.isInteger(stockQty) || stockQty < 0) throw fail(400, "INVALID_INPUT", "Invalid input", { stockQty: ["Enter a whole number, 0 or more"] });
    const item: Item = { id: nextId("bar-item"), version: 1, name: n, price: money(minor(c.body.priceMinor, "priceMinor"), cur), stockQty, active: true, deleted: false };
    items.push(item);
    return pub(item);
  });
  route("PATCH", `${A}/bar/items/:id`, (c) => {
    const item = findItem(c.params.id);
    version(item, c.body);
    if (c.body.name !== undefined) { const n = name(c.body.name); dupName(n, item.id); item.name = n; }
    if (c.body.priceMinor !== undefined) item.price = money(minor(c.body.priceMinor, "priceMinor"), cur);
    if (typeof c.body.active === "boolean") item.active = c.body.active;
    item.version += 1;
    return pub(item);
  });
  route("POST", `${A}/bar/items/:id/stock`, (c) => {
    const item = findItem(c.params.id);
    const delta = c.body.delta;
    const reason = c.body.reason ?? "restock";
    if (typeof delta !== "number" || !Number.isInteger(delta) || delta === 0) throw fail(400, "INVALID_INPUT", "Invalid input", { delta: ["Enter a quantity other than 0"] });
    if (reason !== "restock" && reason !== "adjust") throw fail(400, "INVALID_INPUT", "Invalid input", { reason: ["Invalid"] });
    if (reason === "restock" && delta < 0) throw fail(400, "INVALID_INPUT", "A restock adds stock; use an adjustment to take stock off", { delta: ["must be positive for a restock"] });
    if (item.stockQty + delta < 0) throw fail(400, "INVALID_INPUT", `Only ${item.stockQty} in stock`, { delta: ["would take stock below zero"] });
    item.stockQty += delta;
    item.version += 1;
    return pub(item);
  });

  route("GET", `${A}/bar/orders`, (c) => {
    const state = c.query.state ?? "open";
    if (!["open", "placed", "served", "cancelled", "all"].includes(state)) throw fail(400, "INVALID_INPUT", "invalid state", { state: ["invalid"] });
    const want = state === "open" || state === "placed" ? "placed" : state;
    const rows = orders.filter((o) => (want === "all" || o.state === want) && (!c.query.bookingId || o.bookingId === c.query.bookingId));
    rows.sort((a, b) => (want === "placed" ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)));
    return { items: rows, openCount: orders.filter((o) => o.state === "placed").length };
  });
  route("POST", `${A}/bar/orders`, (c) => {
    const b = findBooking(typeof c.body.bookingId === "string" ? c.body.bookingId : "");
    if (b.state !== "live") throw fail(409, "INVALID_TRANSITION", "The bar is open only while the session is live");
    const lines = c.body.lines;
    if (!Array.isArray(lines) || lines.length === 0) throw fail(400, "INVALID_INPUT", "Invalid input", { lines: ["Add at least one item"] });
    const want = new Map<string, number>();
    for (const l of lines as { itemId?: unknown; qty?: unknown }[]) {
      if (typeof l.itemId !== "string" || typeof l.qty !== "number" || !Number.isInteger(l.qty) || l.qty < 1 || l.qty > 50) throw fail(400, "INVALID_INPUT", "Invalid input", { lines: ["Each line needs an item and a quantity from 1 to 50"] });
      want.set(l.itemId, (want.get(l.itemId) ?? 0) + l.qty);
    }
    const picked = [...want].map(([id, qty]) => ({ item: findItem(id), qty }));
    for (const { item, qty } of picked) {
      if (item.deleted || !item.active) throw fail(409, "RESOURCE_INACTIVE", `${item.name} is not on the menu`);
      if (item.stockQty < qty) throw fail(400, "INVALID_INPUT", item.stockQty === 0 ? `${item.name} is out of stock` : `Only ${item.stockQty} ${item.name} left`, { lines: [`${item.name}: only ${item.stockQty} left`] });
    }
    let total = 0;
    for (const { item, qty } of picked) { item.stockQty -= qty; item.version += 1; total += Number(item.price.amountMinor) * qty; }
    const order: BarOrder = {
      id: nextId("bar-order"), version: 1, bookingId: b.id, bookingReference: b.reference ?? null, customerName: b.customerName ?? null, stationLabel: b.stationName ?? null,
      source: "admin", state: "placed", total: money(total, cur),
      lines: picked.map(({ item, qty }) => ({ itemId: item.id, name: item.name, qty, unitPrice: item.price })),
      createdAt: now().toISOString(), servedAt: null,
    };
    orders.push(order);
    return order;
  });
  route("POST", `${A}/bar/orders/:id/serve`, (c) => {
    const o = findOrder(c.params.id);
    if (o.state === "served") return o;
    if (o.state !== "placed") throw fail(409, "INVALID_TRANSITION", `A ${o.state} order cannot be served`);
    if (c.body.expectedVersion !== undefined) version(o, c.body);
    o.state = "served"; o.servedAt = now().toISOString(); o.version += 1;
    return o;
  });
  route("POST", `${A}/bar/orders/:id/cancel`, (c) => {
    const o = findOrder(c.params.id);
    if (o.state === "cancelled") return o;
    if (o.state !== "placed") throw fail(409, "INVALID_TRANSITION", "A served order cannot be cancelled");
    version(o, c.body);
    for (const l of o.lines) { const i = findItem(l.itemId); i.stockQty += l.qty; i.version += 1; }
    o.state = "cancelled"; o.version += 1;
    return o;
  });

  route("GET", `${A}/bookings/:id/bar`, (c) => tab(findBooking(c.params.id).id));
  route("POST", `${A}/bookings/:id/bar/settle`, (c) => {
    const b = findBooking(c.params.id);
    if (b.state !== "live" && b.state !== "completed") throw fail(409, "INVALID_TRANSITION", "Only a live or completed session has a bar tab to settle");
    const t = totals(b.id);
    if (t.due === 0) throw fail(409, "INVALID_TRANSITION", "The bar tab has nothing due");
    if (c.body.method !== "cash" && c.body.method !== "upi") throw fail(400, "INVALID_INPUT", "Invalid input", { method: ["Choose cash or UPI"] });
    if (c.body.utr !== undefined && (typeof c.body.utr !== "string" || !/^[A-Za-z0-9]{6,30}$/.test(c.body.utr))) throw fail(400, "INVALID_INPUT", "Invalid input", { utr: ["UTR must be 6 to 30 letters or digits"] });
    const amount = c.body.amountMinor === undefined ? t.due : minor(c.body.amountMinor, "amountMinor");
    if (amount <= 0 || amount > t.due) throw fail(400, "INVALID_INPUT", "The amount must be between 1 and what is due", { amountMinor: [`at most ${t.due}`] });
    const list = payments.get(b.id) ?? [];
    list.push({ id: nextId("bar-pay"), amount: money(amount, cur), method: c.body.method, utr: typeof c.body.utr === "string" ? c.body.utr.toUpperCase() : null, note: typeof c.body.note === "string" ? c.body.note : null, createdAt: now().toISOString() });
    payments.set(b.id, list);
    return tab(b.id);
  });
}
