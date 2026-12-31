import type { Transport } from "../transport";
import type { BarItem, BarOrder, BarPayment, BarTab } from "../bar";

/**
 * In-memory stand-in for the bar routes, used only with NEXT_PUBLIC_API_MODE=mock (local preview and e2e).
 * The real bar API is called straight against the backend, so without this the mock preview has no bar data.
 */
const money = (n: number) => ({ amountMinor: String(n * 100), currency: "INR" });

export function createMockBarTransport(): Transport {
  const items: BarItem[] = [
    { id: "bi-1", version: 1, name: "Cold coffee", price: money(90), stockQty: 24, active: true },
    { id: "bi-2", version: 1, name: "Masala chips", price: money(40), stockQty: 31, active: true },
    { id: "bi-3", version: 1, name: "Water bottle", price: money(20), stockQty: 60, active: true },
    { id: "bi-4", version: 1, name: "Energy drink", price: money(120), stockQty: 0, active: true },
  ];
  const orders: BarOrder[] = [
    { id: "bo-1", version: 1, bookingId: "bk-1", bookingReference: null, customerName: "Asha Kulkarni", stationLabel: "Console 1", source: "customer", state: "placed", total: money(130), lines: [{ itemId: "bi-1", name: "Cold coffee", qty: 1, unitPrice: money(90) }, { itemId: "bi-2", name: "Masala chips", qty: 1, unitPrice: money(40) }], createdAt: new Date(Date.now() - 4 * 60_000).toISOString(), servedAt: null },
  ];
  let seq = 2;
  const settlements = new Map<string, BarPayment[]>();
  const tab = (bookingId: string): BarTab => {
    const mine = orders.filter((o) => o.bookingId === bookingId && o.state !== "cancelled");
    const total = mine.reduce((n, o) => n + BigInt(o.total.amountMinor), 0n);
    const payments = settlements.get(bookingId) ?? [];
    const paid = payments.reduce((n, p) => n + BigInt(p.amount.amountMinor), 0n);
    return { bookingId, ordered: { amountMinor: String(total), currency: "INR" }, paid: { amountMinor: String(paid), currency: "INR" }, due: { amountMinor: String(total > paid ? total - paid : 0n), currency: "INR" }, orders: mine, payments: [...payments] };
  };
  return {
    async request(req) {
      const path = req.path.replace(/^\/api\/v1\/admin\/venues\/[^/]+/, "");
      const body = (req.body ?? {}) as Record<string, unknown>;
      let m: RegExpMatchArray | null;
      if (req.method === "GET" && path === "/bar/items") {
        const status = String(req.query?.status ?? "active");
        const list = items.filter((it) => (status === "archived" ? Boolean(it.archivedAt) : status === "all" ? true : !it.archivedAt));
        return { items: list };
      }
      if (req.method === "GET" && path === "/bar/orders") {
        const state = String(req.query?.state ?? "open");
        const list = orders.filter((o) => (state === "open" ? o.state === "placed" : state === "all" || o.state === state));
        return { items: list, openCount: orders.filter((o) => o.state === "placed").length };
      }
      if (req.method === "POST" && path === "/bar/orders") {
        const lines = (body.lines as { itemId: string; qty: number }[]).map((l) => {
          const it = items.find((i) => i.id === l.itemId)!;
          it.stockQty -= l.qty;
          return { itemId: it.id, name: it.name, qty: l.qty, unitPrice: it.price };
        });
        const total = lines.reduce((n, l) => n + Number(l.unitPrice.amountMinor) * l.qty, 0);
        const o: BarOrder = { id: `bo-${seq++}`, version: 1, bookingId: String(body.bookingId), bookingReference: null, customerName: "Customer", stationLabel: "Station", source: "admin", state: "placed", total: { amountMinor: String(total), currency: "INR" }, lines, createdAt: new Date().toISOString(), servedAt: null };
        orders.unshift(o);
        return o;
      }
      if (req.method === "POST" && (m = path.match(/^\/bar\/orders\/([^/]+)\/(serve|cancel)$/))) {
        const o = orders.find((x) => x.id === m![1]);
        if (!o) throw new Error("Order not found");
        o.state = m[2] === "serve" ? "served" : "cancelled";
        o.version += 1;
        o.servedAt = m[2] === "serve" ? new Date().toISOString() : null;
        return o;
      }
      if (req.method === "GET" && (m = path.match(/^\/bookings\/([^/]+)\/bar$/))) return tab(m[1]!);
      if (req.method === "POST" && (m = path.match(/^\/bookings\/([^/]+)\/bar\/settle$/))) {
        const bookingId = m[1]!;
        const due = BigInt(tab(bookingId).due.amountMinor);
        const amountMinor = body.amountMinor === undefined ? String(due) : String(body.amountMinor);
        if (!/^\d+$/.test(amountMinor) || BigInt(amountMinor) <= 0n || BigInt(amountMinor) > due) throw new Error("The amount must be between 1 and what is due");
        if (body.method !== "cash" && body.method !== "upi") throw new Error("Choose cash or UPI");
        const payment: BarPayment = { id: `bp-${seq++}`, amount: { amountMinor, currency: "INR" }, method: body.method, utr: typeof body.utr === "string" ? body.utr.toUpperCase() : null, note: typeof body.note === "string" ? body.note : null, createdAt: new Date().toISOString() };
        settlements.set(bookingId, [...(settlements.get(bookingId) ?? []), payment]);
        return tab(bookingId);
      }
      if (req.method === "POST" && path === "/bar/items") {
        const it: BarItem = { id: `bi-${seq++}`, version: 1, name: String(body.name), price: { amountMinor: String(body.priceMinor), currency: "INR" }, stockQty: Number(body.stockQty ?? 0), active: true };
        items.push(it);
        return it;
      }
      if (req.method === "POST" && (m = path.match(/^\/bar\/items\/([^/]+)\/archive$/))) {
        const it = items.find((x) => x.id === m![1]);
        if (!it) throw new Error("Item not found");
        it.active = false;
        it.archivedAt = new Date().toISOString();
        it.version += 1;
        return it;
      }
      if ((m = path.match(/^\/bar\/items\/([^/]+)(\/stock)?$/))) {
        const it = items.find((x) => x.id === m![1]);
        if (!it) throw new Error("Item not found");
        if (m[2]) it.stockQty += Number(body.delta ?? 0);
        else Object.assign(it, { ...(body.name ? { name: String(body.name) } : {}), ...(body.priceMinor ? { price: { amountMinor: String(body.priceMinor), currency: "INR" } } : {}), ...(typeof body.active === "boolean" ? { active: body.active } : {}) });
        it.version += 1;
        return it;
      }
      throw new Error(`Mock bar: unhandled ${req.method} ${path}`);
    },
  };
}
