import type { ListParams, ResourceKind } from "@/lib/api/schemas";

/**
 * Query key factory. EVERY venue data key starts with ["venue", venueId], so
 * switching venue or logging out can drop the whole tenant cache at once.
 * Use these factories; never write literal keys in features.
 */
const root = (venueId: string) => ["venue", venueId] as const;

export const queryKeys = {
  session: ["session"] as const,
  venue: (venueId: string) => ({
    all: root(venueId),
    resource: (kind: ResourceKind) => ({
      all: [...root(venueId), "resource", kind] as const,
      list: (params?: ListParams) => [...root(venueId), "resource", kind, "list", params ?? {}] as const,
      detail: (id: string) => [...root(venueId), "resource", kind, "detail", id] as const,
    }),
    bookings: {
      all: [...root(venueId), "bookings"] as const,
      list: (params?: object) => [...root(venueId), "bookings", "list", params ?? {}] as const,
      detail: (id: string) => [...root(venueId), "bookings", "detail", id] as const,
    },
    holds: (kind: string) => [...root(venueId), "holds", kind] as const,
    sessions: { all: [...root(venueId), "sessions"] as const, list: (params?: object) => [...root(venueId), "sessions", "list", params ?? {}] as const },
    attention: { all: [...root(venueId), "attention"] as const, list: (params?: object) => [...root(venueId), "attention", "list", params ?? {}] as const },
    liveFloor: (at?: string) => [...root(venueId), "live-floor", at ?? "now"] as const,
    calendar: (params: object) => [...root(venueId), "calendar", params] as const,
    availability: (params: object) => [...root(venueId), "availability", params] as const,
    freeStations: (params: object) => [...root(venueId), "availability", "free-stations", params] as const,
    paymentMethods: [...root(venueId), "payment-methods"] as const,
    customer: (customerId: string) => ({
      memberships: [...root(venueId), "customer", customerId, "memberships"] as const,
      rewards: [...root(venueId), "customer", customerId, "rewards"] as const,
      ledger: (params?: object) => [...root(venueId), "customer", customerId, "ledger", params ?? {}] as const,
    }),
    memberships: {
      all: [...root(venueId), "memberships"] as const,
      list: (params?: object) => [...root(venueId), "memberships", "list", params ?? {}] as const,
      detail: (id: string) => [...root(venueId), "memberships", "detail", id] as const,
    },
    payments: { all: [...root(venueId), "payments"] as const, list: (params?: object) => [...root(venueId), "payments", "list", params ?? {}] as const },
    refunds: { all: [...root(venueId), "refunds"] as const, list: (params?: object) => [...root(venueId), "refunds", "list", params ?? {}] as const },
    documents: {
      all: [...root(venueId), "documents"] as const,
      list: (params?: object) => [...root(venueId), "documents", "list", params ?? {}] as const,
      detail: (id: string) => [...root(venueId), "documents", "detail", id] as const,
      booking: (bookingId: string) => [...root(venueId), "documents", "booking", bookingId] as const,
      receipt: (paymentId: string) => [...root(venueId), "documents", "receipt", paymentId] as const,
      settings: [...root(venueId), "documents", "settings"] as const,
    },
    /** Prefix of every dues query (venue-wide and per customer). */
    duesAll: [...root(venueId), "dues"] as const,
    dues: (params?: object) => [...root(venueId), "dues", params ?? {}] as const,
    customerDues: (customerId: string, params?: object) => [...root(venueId), "dues", "customer", customerId, params ?? {}] as const,
    reportRuns: { list: (params?: object) => [...root(venueId), "report-runs", "list", params ?? {}] as const, detail: (id: string) => [...root(venueId), "report-runs", "detail", id] as const },
    autopay: (membershipId: string) => [...root(venueId), "autopay", membershipId] as const,
    dailyClosing: (date: string) => [...root(venueId), "daily-closing", date] as const,
    reports: (params: object) => [...root(venueId), "reports", params] as const,
    exports: (id: string) => [...root(venueId), "exports", id] as const,
    audit: (params?: object) => [...root(venueId), "audit", params ?? {}] as const,
    ops: [...root(venueId), "ops"] as const,
    config: (kind: string) => [...root(venueId), "config", kind] as const,
    configVersions: (kind: string) => [...root(venueId), "config", kind, "versions"] as const,
  }),
};
