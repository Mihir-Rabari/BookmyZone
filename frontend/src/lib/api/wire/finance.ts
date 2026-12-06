/**
 * Mappers of the wire adapter for payments, refunds, expenses, daily closing, reports, exports,
 * customer rewards and the ops status endpoints. Several of these responses are open objects in the
 * OpenAPI document (`additionalProperties: true`), so the shapes below come from the backend
 * services and are covered by fixtures in wire.test.ts (BLOCKERS B-006).
 */
import { arr, isObj, str, type Json } from "./bookings";

const num = (v: unknown, fallback = 0) => (typeof v === "number" ? v : fallback);
const nullableStr = (v: unknown) => (typeof v === "string" ? v : null);
const zero = (currency: string) => ({ amountMinor: "0", currency });

// ---------- payments and refunds ----------
export type RefundedByPayment = Map<string, bigint>;

/** Sum of refunds that did not fail, per payment id. */
export function refundedTotals(refunds: Json[]): RefundedByPayment {
  const m: RefundedByPayment = new Map();
  for (const r of refunds) {
    if (r.state === "failed" || !isObj(r.amount)) continue;
    m.set(str(r.paymentId), (m.get(str(r.paymentId)) ?? 0n) + BigInt(str((r.amount as Json).amountMinor, "0")));
  }
  return m;
}

/** PaymentDto to the UI payment. `refunded` comes from the refunds list; a payment has no partial/refunded state of its own. */
export function paymentToUi(w: Json, refunded: RefundedByPayment): Json {
  const amount = w.amount as Json;
  const currency = str(amount.currency, "INR");
  const done = refunded.get(str(w.id)) ?? 0n;
  const total = BigInt(str(amount.amountMinor, "0"));
  let status = str(w.state);
  if (status === "captured" && done > 0n) status = done >= total ? "refunded" : "partial_refund";
  return {
    id: w.id,
    version: w.version,
    bookingId: nullableStr(w.bookingId),
    membershipId: nullableStr(w.membershipId),
    method: w.method,
    status,
    amount,
    refunded: { amountMinor: done.toString(), currency },
    createdAt: w.createdAt,
    ...(w.source !== undefined ? { bookingReference: nullableStr(w.bookingReference), customerName: nullableStr(w.customerName), customerPhone: nullableStr(w.customerPhone), source: w.source, utr: nullableStr(w.utr), note: nullableStr(w.note), capturedAt: nullableStr(w.capturedAt) } : {}),
  };
}

export function refundToUi(w: Json): Json {
  return { id: w.id, version: w.version, paymentId: w.paymentId, status: w.state, amount: w.amount, reason: str(w.reason), createdAt: w.createdAt };
}

/** `POST /payments/orders` returns the order itself; the UI model wraps it with a pending payment view. */
export function paymentOrderToUi(w: Json): Json {
  const amount = w.amount as Json;
  return {
    payment: {
      id: w.id,
      version: w.version,
      bookingId: nullableStr(w.bookingId),
      membershipId: nullableStr(w.membershipId),
      method: w.method,
      status: w.state === "created" || w.state === "pending" ? w.state : "created",
      amount,
      refunded: zero(str(amount.currency, "INR")),
      createdAt: w.createdAt,
    },
    providerOrderId: nullableStr(w.providerOrderId),
  };
}

// ---------- expenses ----------
export function expenseToUi(w: Json): Json {
  return {
    id: w.id,
    version: w.version,
    name: str(w.category),
    status: "active",
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
    category: str(w.category),
    amount: w.amount,
    incurredOn: w.businessDate,
    note: nullableStr(w.receiptRef),
    method: w.method,
    reversalOfId: nullableStr(w.reversalOfId),
    reversible: false,
  };
}

/** UI expense input to the create and update bodies. The method is required by the contract. */
export function expenseToWire(input: Json, currency: string): Json {
  const out: Json = {};
  if (input.category !== undefined) out.category = input.category;
  if (isObj(input.amount)) out.amount = input.amount;
  else if (typeof input.amountMinor === "string") out.amount = { amountMinor: input.amountMinor, currency };
  if (input.incurredOn !== undefined) out.businessDate = input.incurredOn;
  if (typeof input.method === "string") out.method = input.method;
  if (typeof input.note === "string" && input.note) out.receiptRef = input.note;
  if (typeof input.expectedVersion === "number") out.expectedVersion = input.expectedVersion;
  return out;
}

// ---------- daily closing ----------
export function closingPreviewToUi(w: Json): Json {
  const c = isObj(w.components) ? w.components : {};
  const u = isObj(w.unresolved) ? w.unresolved : {};
  return {
    date: w.businessDate,
    expectedCash: w.expectedCash,
    onlineCaptured: c.onlineCaptured,
    cashCaptured: c.cashCaptured,
    cashRefunded: c.cashRefunded,
    cashExpenses: c.cashExpenses,
    unresolvedCases: num(u.openAttentionCases),
    liveSessions: num(u.liveSessions),
    closed: num(w.latestRevision) > 0,
    version: num(w.nextRevision, num(w.latestRevision) + 1),
  };
}
export function closingResultToUi(w: Json): Json {
  const expected = w.expectedCash as Json;
  const currency = str(expected.currency, "INR");
  return {
    date: w.businessDate,
    expectedCash: expected,
    actualCash: w.actualCash,
    difference: { amountMinor: str(w.differenceSignedMinor, "0"), currency },
    version: w.revision,
  };
}

// ---------- reports ----------
/** Flatten one report row: money becomes `<key>Minor` numbers, nested maps become `<key>_<sub>`. */
function flatten(row: Json, prefix = ""): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(row)) {
    const key = prefix ? `${prefix}_${k}` : k;
    if (isObj(v) && typeof v.amountMinor === "string") out[`${key}Minor`] = Number(v.amountMinor);
    else if (isObj(v)) Object.assign(out, flatten(v, key));
    else if ((typeof v === "number" || typeof v === "string") && /Minor$/.test(k)) out[key.replace(/SignedMinor$/, "Minor")] = Number(v);
    else if (typeof v === "number" || typeof v === "string") out[key] = v;
  }
  return out;
}

/** UI report type to the contract report type, and to the export type that carries the same data. */
export const REPORT_WIRE: Record<string, string> = { revenue: "sales", bookings: "bookings", occupancy: "occupancy", loyalty: "loyalty", cash: "cash" };
export const EXPORT_WIRE: Record<string, string> = { revenue: "payments", bookings: "bookings", occupancy: "occupancy", loyalty: "loyalty", cash: "closings" };

/** ReportResponse (`items`, `totals`, head fields) to the UI report. Totals keep money as money. */
export function reportToUi(w: Json, uiType: string): Json {
  const summary: Record<string, unknown> = {};
  const totals = isObj(w.totals) ? w.totals : {};
  const currency = str(w.currency, "INR");
  const addTotal = (key: string, v: unknown) => {
    if (isObj(v) && typeof v.amountMinor === "string") summary[key] = v;
    else if (isObj(v)) for (const [k2, v2] of Object.entries(v)) addTotal(`${key}_${k2}`, v2);
    else if (typeof v === "number") summary[key] = v;
    else if (typeof v === "string") summary[key] = k_isMinor(key) ? { amountMinor: v, currency } : v;
  };
  for (const [k, v] of Object.entries(totals)) addTotal(k.replace(/SignedMinor$/, "Minor"), v);
  // The UI names the sales total "total revenue" (the overview card reads it).
  if (uiType === "revenue" && summary.collected !== undefined) {
    summary.totalRevenue = summary.collected;
    delete summary.collected;
  }
  const series = arr(w.items).map((r) => flatten(r));
  return { type: uiType, from: w.from, to: w.to, summary, series };
}
const k_isMinor = (k: string) => k.endsWith("Minor");

// ---------- exports ----------
export function exportToUi(w: Json): Json {
  return { id: w.id, type: w.type, format: w.format, status: w.status, rowCount: typeof w.rowCount === "number" ? w.rowCount : null, expiresAt: nullableStr(w.expiresAt) };
}
export function exportDownloadToUi(w: Json): Json {
  return { filename: w.filename, contentType: w.contentType, sizeBytes: w.sizeBytes, contentBase64: w.contentBase64 };
}

// ---------- rewards and ledger ----------
const LEDGER_KIND: Record<string, string> = { earn: "earned", reserve: "reserved", release: "released", consume: "consumed", forfeit: "forfeited", expire: "expired", adjust: "adjusted" };
export function ledgerEntryToUi(w: Json): Json {
  return { id: w.id, at: w.createdAt, kind: LEDGER_KIND[str(w.kind)] ?? w.kind, minutes: w.minutesDelta, bookingId: nullableStr(w.bookingId), note: nullableStr(w.reason) };
}
export function rewardsToUi(w: Json): Json {
  const b = isObj(w.balances) ? w.balances : {};
  return { availableMinutes: num(b.availableMinutes), reservedMinutes: num(b.reservedMinutes) };
}

// ---------- ops status ----------
export function jobsStatusToUi(w: Json): Json {
  const kinds = arr(w.kinds);
  return {
    jobs: kinds.map((k) => ({
      name: k.kind,
      state: num(k.dead) > 0 ? "dead" : num(k.failing) > 0 ? "retry" : "succeeded",
      lastRunAt: nullableStr(k.lastSuccessAt),
    })),
  };
}
export function backupsStatusToUi(w: Json): Json {
  const failed = num(w.failedSinceLastSuccess) > 0;
  return { lastBackupAt: nullableStr(w.lastSuccessAt), state: w.stale === true ? "stale" : failed ? "failed" : "ok" };
}
