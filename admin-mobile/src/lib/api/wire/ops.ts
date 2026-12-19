/**
 * Mappers of the wire adapter for the operations endpoints that publish DTOs in the contract:
 * `GET /sessions`, `GET /memberships`, `GET /memberships/{id}`, `GET /customers/{id}/memberships`,
 * membership mutations and `GET /audit`. UI model on one side, published DTO on the other
 * (BLOCKERS.md B-005, B-007). Fields the DTO does not carry stay absent; nothing is invented.
 */
import { zonedDateStartIso, addDays } from "@/features/bookings/time";

export type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);
const nullableStr = (v: unknown) => (typeof v === "string" ? v : null);

const minutesBetween = (a: string, b: string) => Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000));

/** SessionDto to the UI session record. `customerName` comes from a customer lookup (the DTO has the id only). */
export function sessionToUi(w: Json, customerName: string): Json {
  const scheduled = isObj(w.scheduled) ? w.scheduled : {};
  // Only a recorded actual start counts: arrival and the booked start are different facts.
  const startedAt = nullableStr(w.actualStartAt);
  const endedAt = nullableStr(w.actualEndAt);
  return {
    id: w.id,
    version: w.version,
    bookingId: w.bookingId,
    stationId: w.stationId,
    stationName: str(w.stationLabel),
    customerName,
    state: w.state,
    startedAt,
    endedAt,
    reservedMinutes: minutesBetween(str(scheduled.startAt), str(scheduled.endAt)),
    actualMinutes: endedAt && typeof w.actualStartAt === "string" ? minutesBetween(w.actualStartAt, endedAt) : null,
    due: isObj(w.due) ? w.due : null,
  };
}

export function sessionQuery(q: Record<string, unknown> | undefined): Record<string, string | number | boolean | undefined> {
  const out: Record<string, string | number | boolean | undefined> = {};
  for (const [k, v] of Object.entries(q ?? {})) {
    if (v === undefined || v === "") continue;
    out[k === "state" ? "status" : k] = v as string | number | boolean;
  }
  return out;
}

/** CustomerMembershipDto, MembershipListItemDto or MembershipDetailDto to the UI membership. */
/** Included and redeemed minutes of a MembershipDetailDto: capacity from the plan's included rules, usage from `benefitUsage.included`. */
export function includedMinutesOf(w: Json): { includedMinutes: number; redeemedMinutes: number; reservedMinutes: number } | null {
  const plan = isObj(w.plan) ? w.plan : null;
  const usage = isObj(w.benefitUsage) ? w.benefitUsage : null;
  if (!plan || !usage || !Array.isArray(plan.rules) || !Array.isArray(usage.included)) return null;
  const capacity = new Map<string, number>();
  for (const r of plan.rules) {
    if (isObj(r) && r.ruleKind === "included" && isObj(r.effect) && typeof r.effect.minutes === "number" && typeof r.id === "string") capacity.set(r.id, r.effect.minutes);
  }
  if (capacity.size === 0) return null;
  let redeemed = 0;
  let reserved = 0;
  for (const u of usage.included) {
    if (!isObj(u) || u.unit !== "minutes") continue;
    if (typeof u.used === "number") redeemed += u.used;
    if (typeof u.reserved === "number") reserved += u.reserved;
  }
  return { includedMinutes: [...capacity.values()].reduce((a, b) => a + b, 0), redeemedMinutes: redeemed, reservedMinutes: reserved };
}

export function membershipToUi(w: Json): Json {
  const consent = isObj(w.autopayConsent) ? w.autopayConsent : null;
  const hasConsent = w.autopayConsent !== undefined ? consent !== null : typeof w.renewalConsentId === "string";
  return {
    id: w.id,
    version: w.version,
    customerId: w.customerId,
    planVersionId: w.planVersionId,
    planName: typeof w.planName === "string" ? w.planName : "Plan no longer available",
    status: w.state,
    startAt: w.startsAt,
    endAt: nullableStr(w.endsAt),
    expiresAt: nullableStr(w.expiresAt ?? w.endsAt),
    ...(typeof w.expiringToday === "boolean" ? { expiringToday: w.expiringToday } : {}),
    autopayEnabled: w.autopayEnabled === true,
    autopayConsent: hasConsent ? "granted" : "none",
    ...(consent && typeof consent.consentedPrice === "string" && /^\d+$/.test(consent.consentedPrice)
      ? { consentedRenewalPrice: { amountMinor: consent.consentedPrice, currency: str(w.priceCurrency, "INR") } }
      : {}),
    ...(includedMinutesOf(w) ?? {}),
  };
}

/**
 * UI consent input to the RenewalConsent request (published, additionalProperties false). Only `providerMandateId` is required;
 * `scope`, `evidenceRef` and `acknowledgedPriceMinor` are sent only when filled, `revoke` only when revoking.
 */
export function consentToWire(body: unknown): Json {
  const b = isObj(body) ? body : {};
  const out: Json = { providerMandateId: str(b.providerMandateId).trim() };
  if (str(b.scope).trim()) out.scope = str(b.scope).trim();
  if (str(b.evidenceRef).trim()) out.evidenceRef = str(b.evidenceRef).trim();
  if (b.granted === false) out.revoke = true;
  else if (/^\d+$/.test(str(b.acknowledgedPriceMinor))) out.acknowledgedPriceMinor = str(b.acknowledgedPriceMinor);
  return out;
}
/** AuditEventDto to the UI audit entry. */
export function auditToUi(w: Json): Json {
  return {
    id: w.id,
    at: w.occurredAt,
    actor: str(w.actorLabel) || str(w.actorUserId) || "system",
    action: w.action,
    entityType: w.entityType,
    entityId: str(w.entityId),
    reason: nullableStr(w.reason),
    correlationId: str(w.correlationId),
  };
}

/** UI filters (dates are venue local days) to the contract filters (`from` inclusive and `to` exclusive instants). */
export function auditQuery(q: Record<string, unknown> | undefined, timeZone: string): Record<string, string | number | boolean | undefined> {
  const out: Record<string, string | number | boolean | undefined> = {};
  for (const [k, v] of Object.entries(q ?? {})) {
    if (v === undefined || v === "") continue;
    if (k === "from" && typeof v === "string") out.from = zonedDateStartIso(v, timeZone);
    else if (k === "to" && typeof v === "string") out.to = zonedDateStartIso(addDays(v, 1), timeZone);
    else out[k] = v as string | number | boolean;
  }
  return out;
}
