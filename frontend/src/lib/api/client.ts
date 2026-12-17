import { z } from "zod";
import { contractError } from "./errors";
import type { Transport, TransportRequest } from "./transport";
import * as S from "./schemas";
import type { ListParams, Page, ResourceKind, ResourceOf } from "./schemas";

/** Options for mutating calls. Financial and booking actions require an idempotency key. */
export interface MutationOptions {
  idempotencyKey: string;
  expectedVersion?: number;
}
export interface ReadOptions {
  signal?: AbortSignal;
}

type V = string; // venueId

/**
 * Typed API surface. One method per endpoint in bmz-backend api-contracts.md.
 * Hooks in src/lib/query wrap these; screens should not call transports directly.
 */
export interface ApiClient {
  auth: {
    session(o?: ReadOptions): Promise<S.Session>;
    login(input: { email: string; password: string }): Promise<S.LoginResult>;
    verifyMfa(input: { code: string }): Promise<S.Session>;
    logout(): Promise<void>;
    /** Starts TOTP enrollment (Better Auth `two-factor/enable`). Needs the current password. Confirm with `verifyMfa`. */
    enableMfa(input: { password: string }): Promise<S.MfaEnrollment>;
    /** Provisioning URI of an existing TOTP secret (`two-factor/get-totp-uri`). Needs the current password. */
    getTotpUri(input: { password: string }): Promise<string>;
    /** Turns TOTP off (`two-factor/disable`). Needs the current password. */
    disableMfa(input: { password: string }): Promise<void>;
    /** Replaces the current password (Better Auth `change-password`). Verifies the current one, signs out other devices and lifts the temporary password gate. */
    changePassword(input: { currentPassword: string; newPassword: string }): Promise<void>;
    requestPasswordReset(input: { email: string }): Promise<void>;
    confirmPasswordReset(input: { token: string; password: string }): Promise<void>;
    /** U-13: an administrator resets another administrator's password. Needs MFA step-up and a reason. Not idempotency-replayed. */
    adminResetPassword(venue: V, input: { userId: string; reason?: string }): Promise<S.AdminPasswordReset>;
  };
  resources: {
    list<K extends ResourceKind>(v: V, kind: K, params?: ListParams, o?: ReadOptions): Promise<Page<ResourceOf<K>>>;
    get<K extends ResourceKind>(v: V, kind: K, id: string, o?: ReadOptions): Promise<ResourceOf<K>>;
    create<K extends ResourceKind>(v: V, kind: K, input: Record<string, unknown>, m: Pick<MutationOptions, "idempotencyKey">): Promise<ResourceOf<K>>;
    update<K extends ResourceKind>(v: V, kind: K, id: string, patch: Record<string, unknown>, m: MutationOptions): Promise<ResourceOf<K>>;
    archive<K extends ResourceKind>(v: V, kind: K, id: string, m: MutationOptions): Promise<ResourceOf<K>>;
    restore<K extends ResourceKind>(v: V, kind: K, id: string, m: MutationOptions): Promise<ResourceOf<K>>;
  };
  availability: {
    search(v: V, input: S.AvailabilitySearchInput, o?: ReadOptions): Promise<z.infer<typeof S.availabilitySearchResultSchema>>;
  };
  quotes: { create(v: V, input: S.QuoteInput): Promise<S.Quote> };
  bookings: {
    list(v: V, params?: ListParams & { from?: string; to?: string; state?: string; customerId?: string; stationId?: string }, o?: ReadOptions): Promise<Page<S.Booking>>;
    get(v: V, id: string, o?: ReadOptions): Promise<S.BookingDetail>;
    /** Active holds: customers who reached checkout (kind "checkout") and pending-payment bookings (kind "booking"). */
    holds(v: V, params?: { kind?: "booking" | "checkout" }, o?: ReadOptions): Promise<S.HoldList>;
    create(v: V, input: S.BookingCreateInput, m: MutationOptions): Promise<z.infer<typeof S.bookingCreateResultSchema>>;
    checkIn(v: V, id: string, input: { actualArrivalAt: string; reason?: string; code?: string }, m: MutationOptions): Promise<z.infer<typeof S.bookingActionResultSchema>>;
    shiftSearch(v: V, id: string, input: { from: string; to: string }): Promise<z.infer<typeof S.shiftSearchResultSchema>>;
    shift(v: V, id: string, input: { startAt: string; reason?: string }, m: MutationOptions): Promise<z.infer<typeof S.bookingActionResultSchema>>;
    adjustArrival(v: V, id: string, input: { actualArrivalAt: string; reason?: string }, m: MutationOptions): Promise<z.infer<typeof S.bookingActionResultSchema>>;
    cancelPreview(v: V, id: string, input: { reason?: string }): Promise<z.infer<typeof S.cancelPreviewSchema>>;
    cancel(v: V, id: string, input: { previewId: string; reason?: string }, m: MutationOptions): Promise<z.infer<typeof S.bookingActionResultSchema>>;
    noShow(v: V, id: string, input: { reason?: string }, m: MutationOptions): Promise<z.infer<typeof S.bookingActionResultSchema>>;
    confirmPayment(v: V, id: string, input: S.ConfirmPaymentInput | { method: "cash"; note?: string; amountPaidMinor?: string }, m: MutationOptions): Promise<z.infer<typeof S.bookingActionResultSchema>>;
  };
  stations: { freeSearch(v: V, input: S.FreeStationSearchInput, o?: ReadOptions): Promise<S.FreeStationSearchResult> };
  loyaltyPools: {
    /** Which other loyalties a draft overlaps and who earns where they meet. Saves nothing. `id` is the loyalty being edited. */
    preview(v: V, draft: Record<string, unknown> & { id?: string }, o?: ReadOptions): Promise<S.PoolPreview>;
    /** What archiving or changing a loyalty touches: progress this month and free hours already earned. */
    impact(v: V, id: string, o?: ReadOptions): Promise<S.PoolImpact>;
  };
  /** Payment methods the venue currently accepts (razorpay is absent while the backend flag is off). */
  venuePayments: { methods(v: V, o?: ReadOptions): Promise<S.PaymentMethod[]> };
  sessions: {
    list(v: V, params?: ListParams & { state?: string }, o?: ReadOptions): Promise<Page<S.SessionRecord>>;
    complete(v: V, id: string, input: { actualEndAt: string; settlement?: S.Settlement; reason?: string }, m: MutationOptions): Promise<z.infer<typeof S.sessionCompleteResultSchema>>;
    /** Price and availability of extending a running session; changes nothing. `minutes` omitted: only the limits. */
    extendPreview(v: V, id: string, input: { minutes?: number }, o?: ReadOptions): Promise<S.ExtendPreview>;
    extend(v: V, id: string, input: { minutes: number; reason?: string }, m: MutationOptions): Promise<z.infer<typeof S.sessionExtendResultSchema>>;
    /** What changing the game of a running session would bill (the rate difference for the time still ahead); changes nothing. */
    changeGamePreview(v: V, id: string, input: S.ChangeGameInput, o?: ReadOptions): Promise<S.ChangeGamePreview>;
    changeGame(v: V, id: string, input: S.ChangeGameInput, m: MutationOptions): Promise<z.infer<typeof S.sessionChangeGameResultSchema>>;
    /** Played and unused minutes and the credit / refund of each settlement, for ending the session at `actualEndAt`. */
    endPreview(v: V, id: string, input: { actualEndAt: string }, o?: ReadOptions): Promise<S.EndPreview>;
  };
  attention: {
    list(v: V, params?: ListParams & { state?: string; kind?: string }, o?: ReadOptions): Promise<Page<S.AttentionCase>>;
    resolve(v: V, id: string, input: { action: S.AttentionAction; reason?: string; actionPayload?: Record<string, unknown> }, m: MutationOptions): Promise<z.infer<typeof S.attentionResolveResultSchema>>;
  };
  liveFloor: { get(v: V, at?: string, o?: ReadOptions): Promise<S.LiveFloor> };
  calendar: {
    get(v: V, params: { from: string; to: string; types?: string[]; stationIds?: string[] }, o?: ReadOptions): Promise<S.CalendarEvent[]>;
  };
  customers: {
    memberships(v: V, customerId: string, o?: ReadOptions): Promise<S.CustomerMembership[]>;
    rewards(v: V, customerId: string, o?: ReadOptions): Promise<z.infer<typeof S.rewardBalanceSchema>>;
    ledger(v: V, customerId: string, params?: ListParams, o?: ReadOptions): Promise<Page<z.infer<typeof S.ledgerEntrySchema>>>;
    addMembership(v: V, customerId: string, input: { planVersionId: string; startAt: string; paymentMethod: S.PaymentMethod }, m: MutationOptions): Promise<S.CustomerMembership>;
  };
  memberships: {
    renew(v: V, id: string, m: MutationOptions): Promise<S.CustomerMembership>;
    cancelRenewal(v: V, id: string, m: MutationOptions): Promise<S.CustomerMembership>;
    consent(v: V, id: string, input: { granted: boolean; providerMandateId: string; scope?: string; evidenceRef?: string; acknowledgedPriceMinor?: string }, m: MutationOptions): Promise<S.CustomerMembership>;
    get(v: V, id: string, o?: ReadOptions): Promise<S.CustomerMembership>;
    list(v: V, params?: ListParams & { expiringWithinDays?: number }, o?: ReadOptions): Promise<Page<S.CustomerMembership>>;
    /** Records the UTR of a UPI membership payment. 409 DUPLICATE_UTR when the UTR is already used in the venue. */
    confirmUpi(v: V, id: string, input: { utr?: string; notes?: string }, m: Pick<MutationOptions, "idempotencyKey">): Promise<S.CustomerMembership>;
    previewPlan(v: V, planId: string, bookingContext: Record<string, unknown>): Promise<z.infer<typeof S.planPreviewSchema>>;
  };
  payments: {
    list(v: V, params?: ListParams, o?: ReadOptions): Promise<Page<S.Payment>>;
    createOrder(v: V, input: { bookingId?: string; membershipId?: string }, m: MutationOptions): Promise<z.infer<typeof S.paymentOrderSchema>>;
    verify(v: V, id: string, input: { providerOrderId: string; providerPaymentId: string; signature: string }, m: MutationOptions): Promise<S.Payment>;
    refund(v: V, id: string, input: { amountMinor: string; reason?: string }, m: MutationOptions): Promise<S.Refund>;
  };
  refunds: { list(v: V, params?: ListParams, o?: ReadOptions): Promise<Page<S.Refund>> };
  dailyClosing: {
    preview(v: V, date: string, o?: ReadOptions): Promise<z.infer<typeof S.dailyClosingPreviewSchema>>;
    submit(v: V, date: string, input: { actualCash: S.Money; reason?: string }, m: MutationOptions): Promise<z.infer<typeof S.dailyClosingResultSchema>>;
  };
  reports: { get(v: V, params: { from: string; to: string; type: string }, o?: ReadOptions): Promise<S.Report> };
  exports: {
    create(v: V, input: { type: string; format: "csv" | "xlsx"; filters?: Record<string, string> }, m: MutationOptions): Promise<S.ExportJob>;
    get(v: V, id: string, o?: ReadOptions): Promise<S.ExportJob>;
    /** The finished file as base64 inside a JSON body. */
    download(v: V, id: string, o?: ReadOptions): Promise<S.ExportDownload>;
  };
  documents: {
    list(v: V, params?: ListParams & { kind?: string; customerId?: string; bookingId?: string; number?: string; from?: string; to?: string }, o?: ReadOptions): Promise<Page<S.InvoiceSummary>>;
    get(v: V, id: string, o?: ReadOptions): Promise<S.InvoiceDocument>;
    forBooking(v: V, bookingId: string, o?: ReadOptions): Promise<S.BookingInvoice>;
    /** Mark unpaid: reverses a manual (cash or UPI) payment. The payment stays on record as voided; the due returns. A reason is optional. */
    voidPayment(v: V, paymentId: string, input: { reason?: string }, m: Pick<MutationOptions, "idempotencyKey">): Promise<S.VoidPaymentResult>;
    receipt(v: V, paymentId: string, o?: ReadOptions): Promise<S.InvoiceDocument>;
    settings(v: V, o?: ReadOptions): Promise<S.InvoiceSettings>;
    updateSettings(v: V, input: { taxRateBps?: number | null; taxRegistrationNumber?: string | null; yearStartMonth?: number; taxPlaceOfSupply?: string | null; taxHsnSac?: string | null; taxHsnSacMembership?: string | null; taxInclusive?: true }, m: MutationOptions): Promise<S.InvoiceSettings>;
  };
  dues: {
    list(v: V, params?: ListParams & { customerId?: string }, o?: ReadOptions): Promise<S.Dues>;
    forCustomer(v: V, customerId: string, params?: ListParams, o?: ReadOptions): Promise<S.Dues>;
    /** Records cash against one booking (the full due when no amount is given). */
    collectBooking(v: V, bookingId: string, input: { amountMinor?: string; method?: "cash" | "upi"; utr?: string }, m: Pick<MutationOptions, "idempotencyKey">): Promise<S.BookingCollection>;
    /** Records cash against the customer's dues, oldest first. At most the total outstanding. */
    collectCash(v: V, customerId: string, input: { amountMinor: string }, m: Pick<MutationOptions, "idempotencyKey">): Promise<S.DuesCollection>;
  };
  reportRuns: {
    list(v: V, params?: ListParams & { from?: string; to?: string; reportType?: string }, o?: ReadOptions): Promise<Page<S.ReportRun>>;
    get(v: V, id: string, o?: ReadOptions): Promise<S.ReportRunDetail>;
  };
  autopay: { get(v: V, membershipId: string, o?: ReadOptions): Promise<S.MembershipAutopay> };
  audit: { list(v: V, params?: ListParams & { entityType?: string; actor?: string; action?: string; from?: string; to?: string }, o?: ReadOptions): Promise<Page<S.AuditEntry>> };
  ops: {
    jobsStatus(v: V, o?: ReadOptions): Promise<z.infer<typeof S.jobsStatusSchema>>;
    backupsStatus(v: V, o?: ReadOptions): Promise<z.infer<typeof S.backupsStatusSchema>>;
  };
  config: {
    get(v: V, kind: S.ConfigKind, o?: ReadOptions): Promise<S.ConfigDoc>;
    preview(v: V, kind: S.ConfigKind, values: Record<string, unknown>, effectiveAt?: string): Promise<z.infer<typeof S.configPreviewSchema>>;
    /** Published versions, newest first. PROVISIONAL: GET /:kind/versions is not yet in api-contracts.md. */
    versions(v: V, kind: S.ConfigKind, o?: ReadOptions): Promise<S.ConfigDoc[]>;
    publish(v: V, kind: S.ConfigKind, input: { values: Record<string, unknown>; resolution?: string; effectiveAt?: string }, m: MutationOptions): Promise<S.ConfigDoc>;
  };
}

const API = "/api/v1";
const AUTH = "/api/auth";

/** Build the client over any Transport. Responses are validated against the zod schemas. */
export function createApiClient(t: Transport): ApiClient {
  async function call<T extends z.ZodType>(
    schema: T,
    req: TransportRequest,
  ): Promise<z.infer<T>> {
    const raw = await t.request(req);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw contractError(req.path, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    }
    return parsed.data;
  }
  const v = (venue: string) => `${API}/venues/${encodeURIComponent(venue)}`;
  const id = encodeURIComponent;
  const body = (b: Record<string, unknown>, m?: Partial<MutationOptions>) =>
    m?.expectedVersion === undefined ? b : { ...b, expectedVersion: m.expectedVersion };
  const mutate = <T extends z.ZodType>(schema: T, path: string, b: Record<string, unknown>, m: Partial<MutationOptions>, method: "POST" | "PATCH" = "POST") =>
    call(schema, { method, path, body: body(b, m), idempotencyKey: m.idempotencyKey });
  const get = <T extends z.ZodType>(schema: T, path: string, query?: TransportRequest["query"], o?: ReadOptions) =>
    call(schema, { method: "GET", path, query, signal: o?.signal });

  return {
    auth: {
      session: (o) => get(S.sessionSchema, `${AUTH}/get-session`, undefined, o),
      login: (input) => call(S.loginResultSchema, { method: "POST", path: `${AUTH}/sign-in/email`, body: input }),
      verifyMfa: (input) => call(S.sessionSchema, { method: "POST", path: `${AUTH}/two-factor/verify-totp`, body: input }),
      enableMfa: (input) => call(S.mfaEnrollmentSchema, { method: "POST", path: `${AUTH}/two-factor/enable`, body: input }),
      getTotpUri: async (input) => (await call(S.mfaTotpUriSchema, { method: "POST", path: `${AUTH}/two-factor/get-totp-uri`, body: input })).totpURI,
      disableMfa: async (input) => {
        await call(S.okSchema, { method: "POST", path: `${AUTH}/two-factor/disable`, body: input });
      },
      logout: async () => {
        await call(S.okSchema, { method: "POST", path: `${AUTH}/sign-out`, body: {} });
      },
      changePassword: async (input) => {
        await call(S.changePasswordResultSchema, { method: "POST", path: `${AUTH}/change-password`, body: { ...input, revokeOtherSessions: true } });
      },
      requestPasswordReset: async (input) => {
        await call(S.okSchema, { method: "POST", path: `${AUTH}/request-password-reset`, body: input });
      },
      adminResetPassword: (venue, input) => call(S.adminPasswordResetSchema, { method: "POST", path: `${v(venue)}/admins/${id(input.userId)}/password-reset`, body: { reason: input.reason } }),
      confirmPasswordReset: async (input) => {
        await call(S.okSchema, { method: "POST", path: `${AUTH}/reset-password`, body: { newPassword: input.password, token: input.token } });
      },
    },
    resources: {
      list: (venue, kind, params, o) =>
        get(S.pageOf(S.resourceSchemas[kind]), `${v(venue)}/${kind}`, params, o) as never,
      get: (venue, kind, rid, o) => get(S.resourceSchemas[kind], `${v(venue)}/${kind}/${id(rid)}`, undefined, o) as never,
      create: (venue, kind, input, m) => mutate(S.resourceSchemas[kind], `${v(venue)}/${kind}`, input, m) as never,
      update: (venue, kind, rid, patch, m) => mutate(S.resourceSchemas[kind], `${v(venue)}/${kind}/${id(rid)}`, patch, m, "PATCH") as never,
      archive: (venue, kind, rid, m) => mutate(S.resourceSchemas[kind], `${v(venue)}/${kind}/${id(rid)}/archive`, {}, m) as never,
      restore: (venue, kind, rid, m) => mutate(S.resourceSchemas[kind], `${v(venue)}/${kind}/${id(rid)}/restore`, {}, m) as never,
    },
    availability: {
      search: (venue, input, o) =>
        call(S.availabilitySearchResultSchema, { method: "POST", path: `${v(venue)}/availability/search`, body: input, signal: o?.signal }),
    },
    quotes: { create: (venue, input) => call(S.quoteSchema, { method: "POST", path: `${v(venue)}/quotes`, body: input }) },
    bookings: {
      list: (venue, params, o) => get(S.pageOf(S.bookingSchema), `${v(venue)}/bookings`, params, o),
      get: (venue, bid, o) => get(S.bookingDetailSchema, `${v(venue)}/bookings/${id(bid)}`, undefined, o),
      holds: (venue, params, o) => get(S.holdListSchema, `${v(venue)}/holds`, params, o),
      create: (venue, input, m) => mutate(S.bookingCreateResultSchema, `${v(venue)}/bookings`, input, m),
      checkIn: (venue, bid, input, m) => mutate(S.bookingActionResultSchema, `${v(venue)}/bookings/${id(bid)}/check-in`, input, m),
      shiftSearch: (venue, bid, input) =>
        call(S.shiftSearchResultSchema, { method: "POST", path: `${v(venue)}/bookings/${id(bid)}/shift-search`, body: input }),
      shift: (venue, bid, input, m) => mutate(S.bookingActionResultSchema, `${v(venue)}/bookings/${id(bid)}/shift`, input, m),
      adjustArrival: (venue, bid, input, m) => mutate(S.bookingActionResultSchema, `${v(venue)}/bookings/${id(bid)}/adjust-arrival`, input, m),
      cancelPreview: (venue, bid, input) =>
        call(S.cancelPreviewSchema, { method: "POST", path: `${v(venue)}/bookings/${id(bid)}/cancel-preview`, body: input }),
      cancel: (venue, bid, input, m) => mutate(S.bookingActionResultSchema, `${v(venue)}/bookings/${id(bid)}/cancel`, input, m),
      noShow: (venue, bid, input, m) => mutate(S.bookingActionResultSchema, `${v(venue)}/bookings/${id(bid)}/no-show`, input, m),
      confirmPayment: (venue, bid, input, m) => mutate(S.bookingActionResultSchema, `${v(venue)}/bookings/${id(bid)}/confirm-payment`, input, m),
    },
    stations: {
      freeSearch: (venue, input, o) => call(S.freeStationSearchResultSchema, { method: "POST", path: `${v(venue)}/stations/free-search`, body: input, signal: o?.signal }),
    },
    loyaltyPools: {
      preview: (venue, draft, o) => call(S.poolPreviewSchema, { method: "POST", path: `${v(venue)}/loyalty-pools/preview`, body: draft, signal: o?.signal }),
      impact: (venue, pid, o) => get(S.poolImpactSchema, `${v(venue)}/loyalty-pools/${id(pid)}/impact`, undefined, o),
    },
    venuePayments: {
      methods: async (venue, o) => (await get(S.venuePaymentMethodsSchema, v(venue), undefined, o)).paymentMethods,
    },
    sessions: {
      list: (venue, params, o) => get(S.pageOf(S.sessionRecordSchema), `${v(venue)}/sessions`, params, o),
      complete: (venue, sid, input, m) => mutate(S.sessionCompleteResultSchema, `${v(venue)}/sessions/${id(sid)}/complete`, input, m),
      extendPreview: (venue, sid, input, o) => call(S.extendPreviewSchema, { method: "POST", path: `${v(venue)}/sessions/${id(sid)}/extend-preview`, body: input, signal: o?.signal }),
      extend: (venue, sid, input, m) => mutate(S.sessionExtendResultSchema, `${v(venue)}/sessions/${id(sid)}/extend`, input, m),
      changeGamePreview: (venue, sid, input, o) => call(S.changeGamePreviewSchema, { method: "POST", path: `${v(venue)}/sessions/${id(sid)}/change-game-preview`, body: input, signal: o?.signal }),
      changeGame: (venue, sid, input, m) => mutate(S.sessionChangeGameResultSchema, `${v(venue)}/sessions/${id(sid)}/change-game`, input, m),
      endPreview: (venue, sid, input, o) => call(S.endPreviewSchema, { method: "POST", path: `${v(venue)}/sessions/${id(sid)}/end-preview`, body: input, signal: o?.signal }),
    },
    attention: {
      list: (venue, params, o) => get(S.pageOf(S.attentionCaseSchema), `${v(venue)}/attention`, params, o),
      resolve: (venue, aid, input, m) => mutate(S.attentionResolveResultSchema, `${v(venue)}/attention/${id(aid)}/resolve`, input, m),
    },
    liveFloor: { get: (venue, at, o) => get(S.liveFloorSchema, `${v(venue)}/live-floor`, { at }, o) },
    calendar: {
      get: async (venue, p, o) => {
        const r = await get(
          S.calendarSchema,
          `${v(venue)}/calendar`,
          { from: p.from, to: p.to, types: p.types?.join(","), stationIds: p.stationIds?.join(",") },
          o,
        );
        return r.events;
      },
    },
    customers: {
      memberships: (venue, cid, o) => get(z.array(S.customerMembershipSchema), `${v(venue)}/customers/${id(cid)}/memberships`, undefined, o),
      rewards: (venue, cid, o) => get(S.rewardBalanceSchema, `${v(venue)}/customers/${id(cid)}/rewards`, undefined, o),
      ledger: (venue, cid, params, o) => get(S.pageOf(S.ledgerEntrySchema), `${v(venue)}/customers/${id(cid)}/ledger`, params, o),
      addMembership: (venue, cid, input, m) => mutate(S.customerMembershipSchema, `${v(venue)}/customers/${id(cid)}/memberships`, input, m),
    },
    memberships: {
      renew: (venue, mid, m) => mutate(S.customerMembershipSchema, `${v(venue)}/memberships/${id(mid)}/renew`, {}, m),
      cancelRenewal: (venue, mid, m) => mutate(S.customerMembershipSchema, `${v(venue)}/memberships/${id(mid)}/cancel-renewal`, {}, m),
      consent: (venue, mid, input, m) => mutate(S.customerMembershipSchema, `${v(venue)}/memberships/${id(mid)}/consent`, input, m),
      confirmUpi: (venue, mid, input, m) => mutate(S.customerMembershipSchema, `${v(venue)}/memberships/${id(mid)}/confirm-upi`, input, m),
      get: (venue, mid, o) => get(S.customerMembershipSchema, `${v(venue)}/memberships/${id(mid)}`, undefined, o),
      list: (venue, params, o) => get(S.pageOf(S.customerMembershipSchema), `${v(venue)}/memberships`, params, o),
      previewPlan: (venue, planId, bookingContext) =>
        call(S.planPreviewSchema, { method: "POST", path: `${v(venue)}/membership-plans/${id(planId)}/preview`, body: { bookingContext } }),
    },
    payments: {
      list: (venue, params, o) => get(S.pageOf(S.paymentSchema), `${v(venue)}/payments`, params, o),
      createOrder: (venue, input, m) => mutate(S.paymentOrderSchema, `${v(venue)}/payments/orders`, input, m),
      verify: (venue, pid, input, m) => mutate(S.paymentSchema, `${v(venue)}/payments/${id(pid)}/verify`, input, m),
      refund: (venue, pid, input, m) => mutate(S.refundSchema, `${v(venue)}/payments/${id(pid)}/refunds`, input, m),
    },
    refunds: { list: (venue, params, o) => get(S.pageOf(S.refundSchema), `${v(venue)}/refunds`, params, o) },
    dailyClosing: {
      preview: (venue, date, o) => get(S.dailyClosingPreviewSchema, `${v(venue)}/daily-closing/${id(date)}/preview`, undefined, o),
      submit: (venue, date, input, m) => mutate(S.dailyClosingResultSchema, `${v(venue)}/daily-closing/${id(date)}`, input, m),
    },
    reports: { get: (venue, p, o) => get(S.reportSchema, `${v(venue)}/reports`, p, o) },
    exports: {
      create: (venue, input, m) => mutate(S.exportJobSchema, `${v(venue)}/exports`, input, m),
      get: (venue, eid, o) => get(S.exportJobSchema, `${v(venue)}/exports/${id(eid)}`, undefined, o),
      download: (venue, eid, o) => get(S.exportDownloadSchema, `${v(venue)}/exports/${id(eid)}/download`, undefined, o),
    },
    documents: {
      list: (venue, params, o) => get(S.pageOf(S.invoiceSummarySchema), `${v(venue)}/invoices`, params, o),
      get: (venue, did, o) => get(S.invoiceDocumentSchema, `${v(venue)}/invoices/${id(did)}`, undefined, o),
      forBooking: (venue, bid, o) => get(S.bookingInvoiceSchema, `${v(venue)}/bookings/${id(bid)}/invoice`, undefined, o),
      voidPayment: (venue, pid, input, m) => mutate(S.voidPaymentResultSchema, `${v(venue)}/payments/${id(pid)}/void`, input, m),
      receipt: (venue, pid, o) => get(S.invoiceDocumentSchema, `${v(venue)}/payments/${id(pid)}/receipt`, undefined, o),
      settings: (venue, o) => get(S.invoiceSettingsSchema, `${v(venue)}/invoice-settings`, undefined, o),
      updateSettings: (venue, input, m) => mutate(S.invoiceSettingsSchema, `${v(venue)}/invoice-settings`, input, m, "PATCH"),
    },
    dues: {
      list: (venue, params, o) => get(S.duesSchema, `${v(venue)}/dues`, params, o),
      forCustomer: (venue, cid, params, o) => get(S.duesSchema, `${v(venue)}/customers/${id(cid)}/dues`, params, o),
      collectBooking: (venue, bid, input, m) => mutate(S.bookingCollectionSchema, `${v(venue)}/bookings/${id(bid)}/payments/cash`, input, m),
      collectCash: (venue, cid, input, m) => mutate(S.duesCollectionSchema, `${v(venue)}/customers/${id(cid)}/dues/collect`, input, m),
    },
    reportRuns: {
      list: (venue, params, o) => get(S.pageOf(S.reportRunSchema), `${v(venue)}/report-runs`, params, o),
      get: (venue, rid, o) => get(S.reportRunDetailSchema, `${v(venue)}/report-runs/${id(rid)}`, undefined, o),
    },
    autopay: { get: (venue, mid, o) => get(S.membershipAutopaySchema, `${v(venue)}/memberships/${id(mid)}/autopay`, undefined, o) },
    audit: { list: (venue, params, o) => get(S.pageOf(S.auditEntrySchema), `${v(venue)}/audit`, params, o) },
    ops: {
      jobsStatus: (venue, o) => get(S.jobsStatusSchema, `${v(venue)}/jobs/status`, undefined, o),
      backupsStatus: (venue, o) => get(S.backupsStatusSchema, `${v(venue)}/backups/status`, undefined, o),
    },
    config: {
      get: (venue, kind, o) => get(S.configDocSchema, `${v(venue)}/${kind}`, undefined, o),
      preview: (venue, kind, values, effectiveAt) =>
        call(S.configPreviewSchema, { method: "POST", path: `${v(venue)}/${kind}/preview`, body: { values, ...(effectiveAt ? { effectiveAt } : {}) } }),
      versions: (venue, kind, o) => get(z.array(S.configDocSchema), `${v(venue)}/${kind}/versions`, undefined, o),
      publish: (venue, kind, input, m) => mutate(S.configDocSchema, `${v(venue)}/${kind}/versions`, input, m),
    },
  };
}
