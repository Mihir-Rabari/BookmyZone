# Backend

# Implementation progress

Last updated: 2026-12-02 (end of FEAT-004). Branch: `docs/backend-architecture-and-rules` (worktree `/projects/sandbox/bmz-backend`). Nothing is pushed.

## Published contract
**OpenAPI: `contracts/openapi.json`** (OpenAPI 3.1.0, committed). Regenerate with `cd backend && npm run openapi:generate`; CI drift check: `npm run openapi:check`. It lists 122 operations, all implemented (including the signed `POST /api/v1/webhooks/razorpay`, which sits outside `/api/v1/admin`). The 501 placeholder controller is now empty; the manifest rows delivered by FEAT-004 carry `plannedIn: 'FEAT-003'` meaning "delivered". Better Auth endpoints under `/api/auth/*` are not duplicated in the file (use the Better Auth client). Error envelope schema is `ErrorEnvelopeDto`.

## Feature status

| Feature | Status |
|---|---|
| FEAT-001 Foundation | **Completed.** Verification evidence in TEST_REPORT.md |
| FEAT-002 Booking core | **Completed.** Evidence and measured concurrency results in TEST_REPORT.md; traceability rows updated only where a named test passed |
| FEAT-003 Memberships, loyalty, payments, refunds, finance | **Completed.** Evidence in TEST_REPORT.md; known gaps listed below and in BLOCKERS B-010..B-013 |
| FEAT-004 Jobs, reports, backups, CI/Docker verification | **Completed.** Evidence in TEST_REPORT.md; gaps in BLOCKERS B-014/B-015 |
| FEAT-005 E2E, acceptance, final verification | Not started |

## What FEAT-001 delivered
- Root docs: REQUIREMENTS_TRACEABILITY.md (all 46 original IDs, 42 acceptance IDs, 38 amendment/engineering items, 10 policies), IMPLEMENTATION_PLAN.md, DECISIONS.md (ADR-001..010 plus open policy table), BLOCKERS.md, TEST_REPORT.md, FINAL_VERIFICATION.md (not final).
- `backend/` app: strict TypeScript, ESLint, zod-validated config (fail fast), pino logging with redaction and correlation ids, helmet, health endpoints (`/health/live`, `/health/ready`), error catalog and envelope, whitelist validation.
- Drizzle schema for the full logical domain (61 tables) and three migrations (`0000_extensions`, `0001_domain_schema` generated, `0002_constraints_and_triggers`): btree_gist exclusion constraint on station allocations, CHECKs, partial unique indexes, composite tenant FKs, append-only/immutability triggers.
- Better Auth: Drizzle adapter, sign-up disabled, controlled bootstrap, TOTP plugin, production-mandatory MFA gate, step-up for refund/config/export/staff, HttpOnly cookies, origin (CSRF) check, rate limits, auth audit events.
- RBAC and venue scoping: `org_admin`, `venue_admin`, `staff`; deny-by-default guard; 404 for out-of-scope venues; real routes `GET /me`, `/venues`, `/venues/:venueId`, `/venues/:venueId/audit`.
- Real PostgreSQL + Redis test harness (`scripts/with-services.mjs`), 17 unit and 34 integration tests, all passing.

## What FEAT-002 delivered
- Cross-cutting (`src/common/`): `IdempotencyService` (same-transaction key rows, replay, mismatch 409), `assertVersion` (409 VERSION_CONFLICT), `TxService` (bounded retry on 40001/40P01), cursor pagination, `ClockService` (testable time), zod input parsing, `@Doc(operationId)` that applies the manifest contract to real routes.
- Catalog CRUD with archive/restore and conflict previews: customers, station types, stations, games, accessories (with compatible stations), asset categories, assets; maintenance windows that allocate stations or accessory stock.
- Versioned configuration: policies (booking_rules, showup, hold, shift, cancellation), pricing (tariff versions), schedule (weekly hours, overnight, exceptions) with preview of affected bookings and explicit resolution.
- Pricing engine (pure, integer paise, precedence, add-ons, monotonic validation), immutable quotes with snapshots.
- Availability search (display only), booking creation with atomic allocation, holds with expiry `min(created+10 min, start)`, lead time with walk-in override, accessory stock over the whole interval.
- Single manual shift (search + confirm), late-arrival adjustment (no allowance use), check-in (idempotent, serialized with show-up expiry, audited recovery), session completion (idempotent, no overtime charge, overrun attention), cancellation preview and cancel, admin no-show, attention list/resolve, live floor.
- Migration `0003_cancellation_previews` (additive).
- Tests: 45 unit, 72 integration, 16 concurrency (all passing). Redis-unreachable variants of every concurrency scenario pass.
- Defect found and fixed by the concurrency suite: lock-order deadlocks (ADR-011, TEST_REPORT.md).

## Not done in FEAT-002 (explicit gaps; the first two were closed by FEAT-003)
- (Closed in FEAT-003) Payment rows, refunds, reward reservation/release/forfeiture/earning and quote `rewardSelection`.
- Show-up sweep and hold expiry exist as service methods (`BookingChangesService.sweepShowups`, `BookingsService.expireDueHolds`) and run lazily; no scheduler calls them yet (FEAT-004).
- `/staff` routes stay 501 (BLOCKERS B-008). `GET /calendar` is FEAT-004.
- Untested at HTTP level: schedule exceptions, availability search under opening hours, asset CRUD, per-customer booking history, premium (own/addon) game pricing end to end (unit-tested only). See Partial rows in REQUIREMENTS_TRACEABILITY.md.
- Early session completion keeps the unused remainder of the allocation (no early release policy decided).

## Not done in FEAT-001 (still open)
- Password reset and invitation emails (BLOCKERS B-003).
- Docker image, compose stack and CI workflow have never run (B-001).
- E2E and acceptance suites do not exist yet.
- Backup-code/recovery flows for TOTP and account lockout beyond Better Auth defaults are not hardened.

## What FEAT-003 delivered
- **Pure engines** (`src/modules/benefits/`): predicate AST validation and evaluation (full-interval windows, bounded depth/nodes, no executable code), access gate (exclusive resources, explicit deny, whole-interval membership coverage), benefit application (special tariff, fixed then percent, half-up once per line, caps, traces), deterministic stacking, reward reservation/coverage/proportional split, progress windows. ADR-012.
- **Memberships** (`modules/memberships`): plan CRUD with immutable versions, default free plan (transactional at customer creation and lazily for older customers), sale (cash immediate, gateway pending), renew, consent/revoke, cancel-renewal, plan preview with explanation.
- **Loyalty** (`modules/loyalty`): program CRUD with immutable versions; append-only reward ledger with reserve/release/consume/forfeit/expire/earn/adjust, idempotency keys, row locks in one global order and the DB trigger `benefit_ledger_no_overspend` (migration 0005); rewards, ledger and manual-adjust routes (`adjustCustomerRewards` was added to the contract).
- **Payments** (`modules/payments`): `PaymentProvider` port, mock adapter, test-mode-only Razorpay adapter, orders from the authoritative quote, verify (signature, ownership, amount), signed webhook with event-id dedupe, late/duplicate capture to attention, reconciliation method, refunds (step-up permission, cap, version, idempotency, gateway failure rollback), payment and refund lists. ADR-013.
- **Finance** (`modules/finance`): expenses, daily-closing preview and append-only revisions.
- **Booking integration**: quote applies access gate, membership benefits and reward selection (`rewardSelection: {minutes}`) and stores a trace and version snapshots; booking creation revalidates benefits, reserves rewards, records cash payment; cancellation executes the refund and releases rewards; hold expiry/release releases rewards; no-show forfeits rewards; completion consumes and earns; shift and adjust-arrival revalidate access, benefit coverage and reward validity.
- Migrations `0004_memberships_payments_finance` (enum value `pending_payment`, relaxed daily-closing cash check) and `0005_benefit_ledger_guard` (trigger). Config now exposes the Razorpay settings and rejects non-test keys.
- Tests: 73 unit, 108 integration, 32 concurrency, all passing (TEST_REPORT.md). Traceability rows moved to Verified only where a named test passed; Partial rows say what is missing.

## Not done in FEAT-003 (explicit gaps)
- `included` membership effects are rejected (B-010). Invoices, receipts and dues are not written (B-012). No autopay/auto-renew execution and no scheduler for hold expiry, show-up sweep, grant expiry or payment reconciliation (B-013); they exist as callable methods: `BookingsService.expireDueHolds`, `BookingChangesService.sweepShowups`, `PaymentsService.reconcile`, `LoyaltyLedgerService.expireDue` (per customer, under lock).
- Razorpay HTTP adapter never executed against Razorpay (B-011). Mock gateway is refused in production, so a production deployment has no online payments until test/live credentials policy is decided (this build rejects live keys on purpose).
- Loyalty window anchoring and earliest-expiry-first are fixed behaviour awaiting owner approval (DECISIONS.md). Cancellation fee basis is the captured amount.
- Online/UPI "pay later" for walk-in is not a feature; a zero-priced booking confirms immediately without a payment row.
- `payments.method` is `upi` or `razorpay` as reported by the gateway; a manual UPI-reference capture flow does not exist.
- Reward grants are restricted to one reservation set per booking (a booking cannot be topped up with more reward minutes after creation).
- Untested at HTTP level: accessory coverage, cross-station reward pricing, exact-instant hold-expiry vs capture race (traceability L04, L05, P01 Partial).

## What FEAT-004 delivered
- **Durable jobs** (`src/modules/jobs/`): Postgres queue on `job_runs` (dedupe key, `SKIP LOCKED`, lease, backoff, dead letter), an in-process scheduler (`JOBS_ENABLED`, `JOB_TICK_SECONDS`) and handlers for hold expiry, show-up sweep, payment reconciliation, reward expiry, export generation/cleanup and job GC. ADR-015. `GET /jobs/status` and `GET /backups/status` (redacted).
- **Reports** (`sales`, `bookings`, `occupancy`, `loyalty`, `cash`), **calendar**, **exports** (9 types, CSV/XLSX, formula-safe, job-based, checksum-verified download, expiry and cleanup, audit) in `src/modules/reports/`. `FinanceService.dayTotals` exposes the existing expected-cash computation.
- **Staff access** (`src/modules/staff/`): list, grant to an existing account, change role, deactivate/reactivate; self-change and org-wide changes refused.
- **Backups**: `scripts/backup.mjs`, `scripts/restore-rehearsal.mjs` (npm `backup`, `backup:rehearse`), `scripts/build-pgtools.sh`; rehearsal measured against real PostgreSQL (TEST_REPORT.md).
- **Infra**: `scripts/lint-yaml.mjs` (`npm run lint:infra`), CI workflow with `verify` and `docker-smoke` jobs, Dockerfile now ships the migrate/backup scripts and `postgresql17-client`, compose has an optional `api` service. `SECURITY_CONTROLS.md` maps threats to controls and evidence.
- Config: `JOBS_ENABLED`, `JOB_TICK_SECONDS`, `EXPORT_DIR`, `EXPORT_TTL_HOURS`; `.env.example` updated. `contracts/openapi.json` regenerated.
- Tests: 79 unit, 131 integration, 32 concurrency, all passing.

## Not done in FEAT-004 (explicit gaps, BLOCKERS B-014)
- Docker image build, compose stack and the CI workflow have still never run (B-001); only their structure was linted and the Dockerfile steps were replayed on the host.
- No notifications, no persisted daily report revisions, no scheduled backup or rehearsal, no S3/KMS, no alert on dead-lettered jobs, no session overrun alert job, no autopay (B-013), no invoices/receipts/dues (B-012), no email invitations (B-003/B-008).
- `export:create` and `staff:manage` step-up is enforced by the shared guard but only the refund path is exercised over HTTP.
- Reports are live queries; large venues may need indexes or materialization (not measured).

## What FEAT-005 delivered
- `backend/test/e2e/admin-journey.spec.ts` (19 tests), `backend/scripts/run-e2e.mjs`, `backend/playwright.config.ts`; `npm run test:e2e` now builds and runs the suite against `dist/main.js` (real PostgreSQL, Redis, MFA required, jobs on). `@playwright/test` 1.65.2 added as a dev dependency. CI workflow runs `npm run test:e2e`.
- Traceability: SH-10, AU-02, B01, S03 moved to Verified; e2e evidence added to P01, O04, O06, A-01, A-22, A-23. FINAL_VERIFICATION.md written with remaining gaps; TEST_REPORT.md has the FEAT-005 section; B-007 updated.
- No product code changed. All suites pass (see TEST_REPORT.md).

## Round 2 FEAT-001: B-016 payment intents (gateway I/O outside transactions)
- New table `payment_intents` (migration `backend/drizzle/0006_payment_intents.sql`, schema `backend/src/db/schema/finance.ts`) and `backend/src/modules/payments/payment-intents.service.ts` (drive, settleRefunds, reconcile). Order creation, refunds (admin, cancellation, attention `cancel_refund`) commit the intent first; the gateway is called after the commit; the result is recorded in a new transaction. Verify reads the gateway before its transaction. The `payment_reconcile` job settles stuck intents before it reconciles orders.
- Provider port gained `findOrderByReceipt` and `listPaymentRefunds` (mock implemented; Razorpay test-mode adapter implemented but never run, B-004/B-011). `TxService` marks open transactions and the adapters refuse gateway I/O inside one.
- API change: a gateway refund whose gateway call failed now answers 201 with `state: requested` (previously 503 with no row); retrying the same Idempotency-Key, or the reconcile job, completes it. Order creation still answers 503 when the gateway is unreachable; the retry reuses the committed order.
- Tests: `backend/test/integration/payment-intents.spec.ts` (10). See BLOCKERS B-016 for what remains unverified.

## Continuation checkpoint
All five features are done. What remains is the gap list in FINAL_VERIFICATION.md (Docker/CI never run, no browser UI e2e, Razorpay adapter never run against Razorpay, AWS, invoices/receipts/dues, autopay, notifications, email flows, persisted daily reports, open owner policy decisions). Prerequisites in a fresh shell: `cd backend && npm ci`; Redis at `/projects/sandbox/.bmz-tools/redis-7.2.5/src/redis-server` (or `REDIS_SERVER_BIN`); `PG_BIN_DIR=/projects/sandbox/.bmz-tools/pg17bin REQUIRE_PG_TOOLS=1` for the backup tests; put `backend/node_modules/.bin` on PATH.

## Round 2 contract changes
- FEAT-004 (invoices, receipts, dues): `GET /venues/{venueId}/invoices` (filters `kind`, `customerId`, `bookingId`, `number`, `from`, `to` as venue-local issue dates; cursor pagination, newest first). Permission `payment:read`.
- FEAT-004: `GET /venues/{venueId}/invoices/{id}` returns the immutable document from its issue snapshot: lines, totals, tax block (null when the venue has no tax rate), `printable.text` (plain text, `contentType: text/plain`). Permission `payment:read`.
- FEAT-004: `GET /venues/{venueId}/bookings/{id}/invoice` returns `{ bookingId, invoice, receipts[], creditNotes[], balance { billed, credited, paid, due } }`. `invoice` is null until the booking is confirmed. Permission `payment:read`.
- FEAT-004: `GET /venues/{venueId}/payments/{id}/receipt` returns the receipt of a captured payment (404 otherwise). Permission `payment:read`.
- FEAT-004: `GET /venues/{venueId}/dues` (optional `customerId`) and `GET /venues/{venueId}/customers/{id}/dues` return `{ totalDue, count, items[], nextCursor }` (customer variant adds `customerId`). Items are live or completed bookings with a balance owed. Permission `payment:read`.
- FEAT-004: `POST /venues/{venueId}/bookings/{id}/payments/cash` (Idempotency-Key required, 201) collects a due in cash; body `{ amountMinor? }` defaults to the whole balance, 400 above the balance, 409 `PAYMENT_STATE_CONFLICT` when nothing is owed. Response `{ payment, receiptId, receiptNumber, balance { due } }`. Permission `payment:record`.
- FEAT-004: `POST /venues/{venueId}/payments/orders` with a `bookingId` now also accepts confirmed, live, completed and released-attention bookings that have a balance owed; the order amount is the server-computed balance. Bookings already fully paid still answer 409 `PAYMENT_STATE_CONFLICT`.
- FEAT-004: `POST /venues/{venueId}/bookings` accepts optional `amountPaidMinor` (cash only, 0..total; omitted = full total). The unpaid rest is a due. 400 for non-cash methods or amounts above the total.
- FEAT-004: `GET`/`PATCH /venues/{venueId}/invoice-settings` (`taxRateBps` null or 0..10000, `taxRegistrationNumber` requires a tax rate, `yearStartMonth` 1..12, `expectedVersion` = venue version). GET needs `finance:read`; PATCH needs `config:write` with step-up and is audited. Changes apply to documents issued afterwards only.
- FEAT-004: customer responses (`listCustomers`, `getCustomers`, create, update, archive, restore) gain read-only `totalSpend` (money: captured payments on the customer's bookings and memberships minus refunds that are not failed) and `bookingCount` (bookings that were confirmed at some point: confirmed, live, completed, no_show, released_attention). `id` was already present.
- FEAT-004: migration `backend/drizzle/0007_invoicing.sql` adds `document_sequences` (gap-free counters, trigger allows only +1 steps and no deletes), `venues.tax_rate_bps`, `venues.tax_registration_number`, `venues.invoice_year_start_month`, and `invoices.series`, `period`, `seq`, `payment_id`, `refund_id` with unique indexes (one invoice per booking or membership, one receipt per payment, one credit note per refund, unique `(venue, series, period, seq)`).
- Review fixes: `PATCH /venues/{venueId}/invoice-settings` answers 400 (`fieldErrors[0].code: documents_issued`) when `yearStartMonth` changes after any document exists. Every cursor endpoint answers 400 `INVALID_INPUT` (`cursor`) for a cursor whose `id` is not a UUID. A gateway payment above the remaining due is recorded and opens an attention case instead of being silently applied. Production config now requires `S3_SSE_KMS_KEY_ID` and an https `S3_ENDPOINT` when a backup or export bucket is set. The daily report email is sent once per recipient. Storage reads fail with an integrity error when the checksum is missing.
- FEAT-004 test change: `test/e2e/admin-journey.spec.ts` operation count is now a lower bound (>= 132) because several round-2 features add operations in parallel; tighten to the exact count after the round is merged. `test/integration/migrations.spec.ts` now reads the migration count from `drizzle/meta/_journal.json`.
- FEAT-006 included minutes and sessions (U-5 default, pending owner confirmation): `included` rule effect is `{ minutes } | { sessions }` plus optional `windowDays` (usage window; default whole membership term). Table `included_usage` (migration 0008): reserved at booking, consumed at session completion, forfeited at confirmed no-show (still counts), released on cancel/hold expiry/hold release (restores). Allowance checked under a row lock on the customer membership; a booking that no longer fits answers `409 INCLUDED_BALANCE_CONFLICT`. A session covers the whole booking for 1 unit and is used first. Quote lines and `eligibleBenefits[].included` carry `includedMinutes`/`allocations`/`availability`; quote `paidMinutes` = duration - reward - included; reward selection may not exceed duration minus included. Booking has `includedMinutes`; cancel-preview has `includedImpact`; cancel returns `includedReleased`; no-show `forfeiture.includedForfeited`; session complete `ledger.consumedIncluded`; plan preview has `included`. Included minutes never earn loyalty progress.
- FEAT-006 autopay (U-3 default, pending owner confirmation): payment port gains `chargeMandate` (mock implements it; Razorpay adapter is test-mode only and UNVERIFIED, mandate id must be `customer_id|token_id`). Job `autopay_renewal` (every 15 min) charges consented, paid, fixed-term memberships ending within 24 h (not older than 3 days) once per (source term, period) via table `autopay_charges` (migration 0008) and the payment intent path (order created through the intent, mandate charged with no transaction open, result settled in a new transaction). No grace period and no automatic retry: a decline withdraws the pending renewal term, records a failed payment, opens an attention case (`kind other`, dedupe `autopay_failed:<id>`); an unconfirmed outcome keeps the term pending for reconciliation. Consent revoke stops charging even for a prepared charge. New `GET /venues/{venueId}/memberships/{id}/autopay` (`listMembershipAutopayCharges`, `membership:read`).
- FEAT-006 password reset: Better Auth `/api/auth/request-password-reset`, `GET /api/auth/reset-password/:token`, `POST /api/auth/reset-password` are active only when `PASSWORD_RESET_ENABLED=true` and SMTP is configured (otherwise 404). Same 200 reply for known and unknown addresses, mail sent without awaiting, `redirectTo` must be a trusted origin (400), link valid 30 minutes and single use, all sessions revoked on reset, 3 emails per address per hour plus 5 requests per IP per 5 minutes (429) when `AUTH_RATE_LIMIT_ENABLED`; audit actions `auth.password_reset_requested`, `auth.password_reset`. Staff invitation email was not added (invitations still need an existing account).
- FEAT-006 daily reports: job `report_daily` (hourly tick, idempotent) stores `report_runs` rows with type `daily_summary`, one per venue and local business date and revision (content in the export storage, sha256 checksum); unchanged data is a no-op, changed data within 7 days after the day closed becomes the next revision. New `GET /venues/{venueId}/report-runs` (`listReportRuns`) and `GET /venues/{venueId}/report-runs/{id}` (`getReportRun`), both `report:read`. Optional summary email to org and venue admins with `DAILY_REPORT_EMAIL_ENABLED=true` (new env var, default false).
- FEAT-006 error catalog: new 409 `INCLUDED_BALANCE_CONFLICT`. Config: `mail.dailyReportEmailEnabled`.
- FEAT-005: new `GET /venues/{venueId}/sessions` (`listSessions`, `booking:read`): filters `status` (live, completed), `stationId`, `bookingId`, `date` (venue-local date of actual start, else arrival, else booked start); cursor pagination, newest first. Items: `id, state, version, bookingId, bookingReference, customerId, stationId, stationLabel, scheduled {startAt,endAt}, actualArrivalAt, actualStartAt, actualEndAt, createdAt, updatedAt`.
- FEAT-005: new `GET /venues/{venueId}/memberships` (`listMemberships`, `membership:read`): filters `status` (derived state: upcoming, active, expired, cancelled, pending_payment), `planId`, `customerId`, `expiringWithinDays` (1..366, active terms ending within the window); cursor pagination. Items are the customer membership shape plus `customerName`.
- FEAT-005: new `GET /venues/{venueId}/memberships/{id}` (`getMembership`, `membership:read`): membership plus `customerName`, `plan` (snapshot of the purchased immutable version with rules), `benefitUsage { windows[], paidMinutesTotal, included[] {ruleId, unit, reserved, used} }`, `autopayConsent` (active consent or null). `GET /customers/{id}/memberships` was already implemented (200, not 501) and now documents `cursor`/`limit`.
- FEAT-005: `GET /venues/{venueId}/audit` gains optional filters `actor` (user id, or system label such as `bootstrap`), `action` (exact), `entityType`, `from` (inclusive) and `to` (exclusive) ISO instants; 400 for invalid instants or `to <= from`.
- FEAT-005: typed response schemas (`backend/src/contracts/dto/response.dto.ts`) replace `additionalProperties: true` for listBookings, getBooking (and `booking` inside create/shift responses via `$ref BookingDto`), getLiveFloor, listAttentionCases, listSessions, listMemberships, getMembership, listCustomerMemberships, create/renew/cancel-renewal membership responses and listAuditEvents. No operation is marked `x-implementation-status: planned` any more (unit test `test/unit/round2-contract.spec.ts` checks this).
- FEAT-005 policy `shift`: new `maxSuccessfulShifts` (0..1, default 1). The limit check, `shiftCount` increment and `permittedActions` read it; the DB CHECK (`shift_count between 0 and 1`) and the one-success unique index stay, so no migration was added. 0 disables manual shifts (409 `SHIFT_LIMIT` with `details.maxSuccessfulShifts`).
- FEAT-005 policy `booking_rules`: new optional `allowedDurationsMinutes` (unique, each a multiple of the slot interval), `minDurationMinutes`, `maxDurationMinutes`. Omitted keeps the old rule (any positive multiple of the slot interval). Quotes, bookings and availability search answer 400 `INVALID_DURATION` (details list the allowed values) for other durations. Preview and publish reject a list duration without a tariff line in the effective tariff (`fieldErrors[].code: price_missing`).
- FEAT-005 grace: the code default for `showup.graceMinutes` stays 15 so existing venues without a published show-up version keep their behavior. Venues created through `AdminBootstrapService.createOrganizationWithVenue`/`createVenue` now get show-up version 1 with `graceMinutes: 10` (AMD initial value), so their first show-up publish uses `expectedVersion: 1`.
- FEAT-005 schedule: several opening windows per weekday are accepted and tested (including an overnight window). New validation: windows must not overlap (also across midnight and the Saturday to Sunday wrap); a non-overnight window must close after it opens; an overnight window must close at or before its opening time.
- FEAT-005 config `effectiveAt`: publish accepts a future `effectiveAt` (applied from that instant; GET shows the old version until then) and rejects one more than 5 minutes in the past (400 `INVALID_CONFIG`, path `effectiveAt`); preview reports the same error in `validationErrors`. Existing bookings keep their quote.
- FEAT-005 player-count pricing: no surcharge field was added. Pricing per player count stays as tariff lines with `playerCount` (FR 7.1, U-14); a per-hour surcharge is not spec-approved.
- FEAT-005 test changes: `booking-lifecycle.spec.ts` zero-grace test publishes show-up with `expectedVersion: 1`; `booking-concurrency.spec.ts` show-up race uses 9/11 minutes (grace 10) instead of 14/16.

## Round 2 review fixes (review 2026-12-03-093144)
- Due over-collection: `PaymentsService.capture` now takes the booking lock and, for a booking that is already confirmed, live or completed, re-derives the balance before recording. A gateway payment above the remaining due is still recorded (the money was taken) and opens a `payment_mismatch` attention case with dedupe key `payment_overcollected:<paymentId>` asking staff to refund the excess. Test: `invoices-dues.spec.ts` "[R2-review] a gateway payment for a due that was settled in cash meanwhile...".
- Cursor ids: `decodeCursor` requires a UUID `id` (400 `INVALID_INPUT`, field `cursor`). Tests: `test/unit/pagination.spec.ts`, and `invoices-dues.spec.ts` for `/invoices`, `/dues`, `/report-runs`, `/payments`, `/refunds`.
- Storage checksum: S3 `getBuffer`/`getToFile` fail with `integrity` when the object has no `sha256` metadata; the local adapter now verifies its `.sha256` sidecar on read and fails closed when it is missing or different. Tests in `test/unit/storage-adapters.spec.ts`.
- Given-up intents: `PaymentIntentsService.reconcile` skips `unknown` intents that exhausted their send attempts until they have been idle for 6 hours (`givenUpBackoffMs` option), so they are no longer polled and incremented every tick. Test in `payment-intents.spec.ts`.
- Lock order: the refund webhook now locks the intent first and the refund second, the same order as `PaymentIntentsService.record`. No dedicated race test (a deadlock window is timing dependent); the existing refund webhook and intent tests pass on the new order.
- Production storage guard: with `NODE_ENV=production` and a backup or export bucket set, config requires `S3_SSE_KMS_KEY_ID` and an https `S3_ENDPOINT` when an endpoint is set. Test in `test/unit/config.spec.ts`.
- Password reset audit: `auth.password_reset_requested` and `auth.password_reset` are recorded once per venue the user can access (org grants fan out to the org's venues), so they appear in the venue audit list. Unknown addresses still get one unscoped event. The per-address lockout is kept and recorded in DECISIONS.md. No new test for the audit scope (not done).
- Daily report mail: one message per recipient; a failure for one recipient is logged and does not stop the others.
- Invoice year start: `PATCH /invoice-settings` rejects a changed `yearStartMonth` once the venue has any document (400, field `yearStartMonth`, code `documents_issued`). Test in `invoices-dues.spec.ts`.
- Not fixed, owner decision: autopay price versus consent (see DECISIONS.md). Not changed: a tax-rate change between booking and payment applies the new rate (documented in "Issuance points").
- Not tested: mid-year change racing with issuing, refund webhook racing `record()`, SMTP per-recipient failure.

## Round 2 review fixes, pass 2 (review 2026-12-03-094329)
- Reset timing: the `/request-password-reset` after-hook no longer awaits the user lookup, the venue-scope join or the audit inserts. They run detached (like the reset mail), so the reply does the same work for known and unknown addresses. Audit rows may appear a few milliseconds after the response.
- Reset actor: `auth.password_reset_requested` is recorded with `actorUserId` null (the caller is unauthenticated); the account stays in `entityId`. `auth.password_reset` keeps the user as actor (the token holder completed it).
- Reset audit test: `password-reset.spec.ts` "[R2-review] request events are recorded after the reply..." checks one row per venue (both venues of an org-wide grant) for a known admin, one unscoped row for an unknown address, null actors, and that the event shows in `GET /venues/{venueId}/audit`.
- Report mail: each failed recipient send now logs `daily report email to a recipient failed: <error>`; the run is still stored. Test: `password-reset.spec.ts` "[R2-review] logs a warning for every recipient whose report mail fails...". Sends stay sequential (bounded by the venue admin count).
- Capture lock order: every path into `capture` (verify, payment webhook, reconciliation, `settleOrder`) now goes through `lockOrderForCapture`, which locks the booking row before the order row, the same order as `createOrder` and cash collection. Checked: `createOrder` reads the open order for the booking without a lock and only inserts new order rows, and the intent and autopay order updates take no booking lock, so no deadlock cycle existed; the change makes the order consistent so a future booking-then-order path cannot create one. Test: `payments-finance.spec.ts` "[R2-review] verify takes the booking lock before the order row..." holds the booking lock from another connection, then updates the order row with a 3 s lock timeout while verify waits.
- Gates: typecheck, lint, build pass; unit 148/148; integration 203/203; concurrency 37/37; `openapi:check` current; e2e 19/19 in 8 of 9 runs (see FINAL_VERIFICATION.md).

## Intermittent e2e failure: [S03][AU-02] (investigation)
- Status: not reproduced, cause unknown. The failing output from the earlier run was not kept.
- Loops run: 15 runs of the single test and 15 full `node scripts/with-services.mjs node scripts/run-e2e.mjs` runs plus one `npm run test:e2e`, all green (19/19).
- Ruled out by reading the code: the auth rate limiter (`AUTH_RATE_LIMIT_ENABLED=false` and `API_RATE_LIMIT_PER_MINUTE=100000` in `run-e2e.mjs`), and the detached password reset audit work (the test never calls `/request-password-reset`, so that path does not run in it). This is reasoning plus the green loops, not a proven cause.
- Diagnostics added: `test/e2e/admin-journey.spec.ts` AU-02 assertions now include status, body and headers of the response in the failure message, so the next failure names the cause. No retries were added.
- Note for loops: logs written under `/tmp` do not survive between sandbox commands; write them inside the workspace.

## Round 3, FEAT-001: baseline, carry-over diagnostics, missing tests
- Baseline on the base commit ead1bcc (`npm ci`, build, typecheck, lint, unit 148/148, concurrency 37/37, openapi current). Integration was 201/203: the two scheduled daily report tests failed because they froze the clock at `now + 26h`, which skips a whole Asia/Kolkata day whenever the suite runs after about 22:00 IST (the report run is for the previous local day, not today). Fixed by freezing at noon of the next local day (`round2-benefits-autopay-reports.spec.ts`). Integration 203/203 afterwards.
- `[S03][AU-02]` (e2e, `admin-journey.spec.ts:50`): not reproduced in 3 full `npm run test:e2e` runs, 150 repeats of the single test with 4 busy CPU loops running, and the base-state runs. The test is the first test to send a request. The only mechanism found that fits a one-off failure of exactly this test is a stale server on the fixed port 38212: `run-e2e.mjs` sent SIGTERM and exited without waiting, so a quick next run could pass the readiness probe against the dying previous server and then see connection resets on its first requests. `run-e2e.mjs` now waits for the server to exit (SIGKILL after 10 s) and refuses to start if the port already answers. This is a probable cause, not a confirmed one: the original failure output was never kept.
- Race fix found while writing the `yearStartMonth` test: `InvoicesService.settings()` read the venue without a lock. A settings change that had checked for documents but not yet committed could commit between that read and the document insert, so a document was numbered with the old year start. The read now takes `FOR SHARE` on the venue row; a settings change (`FOR UPDATE`) waits for in-flight issuances and an issuance waits for an in-flight change, then reads the committed value. Lock order: booking/payment/refund row, then venue share (nothing takes the venue row and then a booking).
- New tests (each fails when the guarded code is reverted, checked by mutation): `test/concurrency/invoice-settings-concurrency.spec.ts` (reverting `FOR SHARE` gives period `2026` instead of `2026-27`), `test/concurrency/refund-webhook-lock-order.spec.ts` (making the webhook lock the refund before the intent times out the intent holder's refund update), and a per-recipient mail failure test in `test/integration/password-reset.spec.ts` (one recipient fails, the others still receive the report, one warning, run stored; a single try/catch around the loop fails it).

## Round 3, FEAT-002: policy changes U-1 to U-7, U-14, grace
- Audit: U-1, U-2, U-4, U-5, U-6, U-7, U-14 already matched the owner decisions; regression tests added for U-1, U-2, U-4, U-14 (see DECISIONS.md "Round 3 owner decisions"). Changed: show-up grace default 15 to 10, and autopay consent now stores plan version and price (U-3).
- Migration 0009 `round3_policy_defaults`: two nullable columns on `renewal_consents`, backfill from the carrying membership, and a guard that published show-up versions keep an explicit `graceMinutes`.
- Tests: `test/unit/round3-policies.spec.ts`, `test/integration/round3-policies.spec.ts`; updated grace expectations in three existing tests.

### Round 3 contract changes
- `POST /venues/{venueId}/memberships/{id}/consent` request: `scope` and `evidenceRef` are now optional (defaults `membership_renewal` and the recording admin); new optional `acknowledgedPriceMinor` (string; 400 `INVALID_INPUT` with field error `price_changed` when it differs from the current renewal price). Response gains `planVersionId` and `consentedPrice` (string minor units, nullable).
- A repeated consent for the same unrevoked mandate rebinds it to the current plan price (this is the fresh consent after a price increase).
- Autopay behavior: a renewal whose price is above the consented price is skipped with an attention case; no charge.
- Default show-up grace is 10 (was 15) for venues without a published show-up version. No API shape change.


## Round 3, FEAT-003: admin-only roles, password reset, refund override, GST configuration, dues, retention (U-8 to U-13)
- Migration 0010 `staff_removal`: every active `staff` grant is deactivated (audited as `admin_access.staff_role_retired`), the enum value and rows stay as history, and `admin_access_no_active_staff_chk` forbids an active staff grant. Code: `src/modules/staff` deleted, `staff:manage` removed from `rbac.ts`, `AdminRole` is `org_admin | venue_admin`, grants with role `staff` are ignored when loading access.
- Migration 0011 `tax_config`: `venues.tax_inclusive` (default true), `tax_place_of_supply`, `tax_hsn_sac`, `tax_hsn_sac_membership`. No tax rate default exists.
- New module `src/modules/admins` (admin-initiated password reset). `MAIL_PROVIDER_VERIFIED` (default false) now gates email self-service reset in addition to `PASSWORD_RESET_ENABLED` and SMTP.
- Refund override: no new route; audit rows now carry `source: admin_override`. Backup retention needed no code change (already `BACKUP_RETENTION_DAYS`, default 30); tests added.
- Tests: `unit/rbac.spec.ts`, `unit/invoice-math.spec.ts`, `unit/config.spec.ts`, `integration/auth.spec.ts`, `jobs-reports-staff.spec.ts` (staff section replaced), `invoices-dues.spec.ts` (GST and customer dues collection), `payments-finance.spec.ts` (refund override), `password-reset.spec.ts`, `backup-storage.spec.ts` (needs `PG_BIN_DIR`), `migrations.spec.ts` (0010 data migration), e2e. The test fixture's second client is now `venueAdmin` (a venue scoped `venue_admin`), replacing `staff`; assertions that only held for the weaker role were removed.
- Not exercised and therefore unverified: real SMTP, Razorpay, S3/KMS, CI, Docker image build. Tax treatment is unverified: see DECISIONS.md, "Items that need accountant or legal verification".

### Round 3 contract changes (FEAT-003)
- Removed: `GET /venues/{venueId}/staff`, `POST /venues/{venueId}/staff`, `PATCH /venues/{venueId}/staff/{id}` (now 404). Permission `staff:manage` is gone; new permission `admin:reset_password`.
- Added: `POST /venues/{venueId}/admins/{userId}/password-reset` (`resetAdminPassword`, body `{reason}`, 201 `{userId, temporaryPassword, sessionsRevoked}`, `Cache-Control: no-store`, step-up, not idempotency-replayed).
- Added: `POST /venues/{venueId}/customers/{id}/dues/collect` (`collectCustomerDuesCash`, `Idempotency-Key`, body `{amountMinor}`, 201 `{customerId, collected, remainingDue, allocations[]}`, permission `payment:record`).
- `GET /invoice-settings` and `PATCH /invoice-settings` gain `taxInclusive` (only `true` accepted; `false` is 400 `exclusive_unsupported`), `taxPlaceOfSupply`, `taxHsnSac`, `taxHsnSacMembership`. `taxRegistrationNumber` is now validated as a GSTIN format (uppercased) and the stored value is the GSTIN.
- Document detail: `venue.placeOfSupply`, `tax.gstin`, `tax.placeOfSupply`, and per line `taxRateBps` and `hsnSac` (null on documents issued before this change). The printable text prints `GSTIN:`, `Place of supply:` and `[HSN/SAC n]`.
- `GET /dues` and `GET /customers/{id}/dues` items gain `paymentStatus` (`unpaid`, `partially_paid`).
- Refund audit rows: `after.source` is `admin_override` for `POST /payments/{id}/refunds` and `cancellation` otherwise. Bootstrap audit action renamed `staff.admin_created` to `admin.created` for new rows.
- New environment variable: `MAIL_PROVIDER_VERIFIED` (default false).

### Round 3 mutation checks (FEAT-003 and the FEAT-002 round3-policies tests)
Each change below was applied temporarily, the named specs were run, and the file was restored. Every mutation was caught (tests failed) except one equivalent mutant.
- FEAT-003: dropping the 0010 CHECK; skipping the 0010 deactivation; reset keeping the target's sessions; reset without the scope check, the self check, or the audit reason; email self-service without the verified attestation; `admin:reset_password` out of the step-up set; a `staff` role entry back in the permission matrix; exclusive pricing accepted; HSN/SAC not snapshotted; GSTIN unvalidated; place of supply not printed; dues allocated newest first; collection above the total allowed; `paymentStatus` always unpaid; refund audit without `source`; blank refund reason accepted; backup retention hard-coded to 30 (config and service).
- FEAT-002: grace default 15; non-exact duration pricing (U-1); default cancellation mode changed; fee not capped at captured; deadline boundary shifted (U-2); autopay price guard off; consent price not stored; stale acknowledged price accepted (U-3). Equivalent mutant: removing `mode === 'none' ||` from `computeCancellation` changes nothing because mode `none` adds no fee. Not mutated: U-4 (12 simultaneous holds) and the migration 0009 guard.

## Round 3, FEAT-004: response schema alignment (frontend B-011) and plan rule names
The published response schemas were stricter than the services (`additionalProperties: false` without the fields the services return). They were found by validating real responses against `contracts/openapi.json`, not by reading code. This is the frontend's "B-011"; BLOCKERS.md B-011 is the unrelated Razorpay adapter item and is unchanged.
- Migration 0012 `plan_rule_names_renewable`: `membership_rules.name` (nullable text) and `membership_versions.renewable` (boolean, default true). Existing rows keep `name` null and `renewable` true.
- Code: `rule-engine.ts` accepts an optional rule `name` (1 to 120 characters); `memberships.service.ts` stores and returns it and the plan-level `renewable`; renewal, consent and the autopay job refuse a non-renewable plan version. A changed name or flag creates a new plan version (versions stay immutable).
- Contract schemas: `entity()` now declares `archivedAt` (archivable resources), makes unset optional fields nullable and lists always-present fields as required. New test `integration/response-contract.spec.ts` (9 tests) sends real requests and validates each body with Ajv against the generated document.

### Round 3 contract changes (FEAT-004)
- `POST/PATCH /membership-plans`: request gains `renewable` (boolean, default true) and an optional `name` on each rule. Response (`createMembershipPlans`, `getMembershipPlans`, `listMembershipPlans`, `updateMembershipPlans`, archive and restore) now declares `active`, `planVersionId`, `versionNo`, `effectiveAt`, `renewable`, `archivedAt`, and each rule carries `name` (null when unset). `renewable: false` makes `POST /memberships/{id}/renew` and `POST /memberships/{id}/consent` answer 422 `INVALID_TRANSITION` and the autopay job skip the plan.
- Loyalty programs (`*LoyaltyPrograms`): responses declare `active`, `programVersionId`, `versionNo`, `effectiveAt`, `archivedAt`.
- Expenses (`*Expenses`): responses declare `reversalOfId` (uuid or null). Expenses have no `archivedAt`.
- `POST /bookings/{id}/cancel-preview` (`previewBookingCancellation`): response declares `captured`, `expiresAt` and `includedImpact.restoredOnCancel` next to `previewId`, `fee`, `refund`, `rewardImpact`; all are required.
- `GET /calendar` (`getCalendar`): event `id` is `<type>:<entityId>` (pattern `booking:` or `maintenance:` plus the uuid), not a bare uuid; `type` is `booking` or `maintenance`; `resourceId` is nullable.
- `POST /quotes` (`createQuote`): each line declares `includedMinutes`.
- `POST /bookings` (`createBooking`): `hold` and `paymentOrder` are `null` when absent (documented as nullable).
- All CRUD resources: optional string, uuid and date properties are nullable in responses (for example customer `phone`, `notes`, `email`), `archivedAt` is declared on archivable resources. No request schema changed except the plan fields above.

### Round 3 review follow-up changes
- Migration 0013 `attention_membership_target`: `attention_cases.membership_id` (nullable, no FK) and the target CHECK accepts it. Autopay price and non-renewable skips attach their case to the membership; no failed `payments` row is created. The already-renewed check now precedes the price check.

### Round 3 contract changes (review follow-up)
- `GET/PATCH /invoice-settings` response gains `taxWarnings` (array of strings, empty unless a rate is set and GSTIN, place of supply or HSN/SAC is missing).
- No other shape changes. Tests: `round3-policies.spec.ts` (manual renewal, no payment row, non-renewable), `concurrency/dues-collect-concurrency.spec.ts`, `response-contract.spec.ts` (consent, dues collect, reset), `invoices-dues.spec.ts` (taxWarnings).

---

## Go-live: temporary password expiry and forced change
* Migration `0014_temp_password_expiry`, env `TEMP_PASSWORD_TTL_HOURS`, guard gate, `/me.mustChangePassword`, `expiresAt` in the reset response, Better Auth hooks for expiry, change and audit (see ADR-016). OpenAPI regenerated and vendored (identical) into `frontend/contracts/openapi.json`.
* Tests: `test/integration/temp-password.spec.ts` (expiry rejection, gate, change clears gate and revokes other sessions, normal users unaffected) and a config unit test. Backend unit 156 passed; integration 221 passed, 15 skipped (19 files, 2 skipped files).

## Fast ops, manual UPI confirmation (task fast-ops-upi, FEAT-002)
* Fixes #4: `completeSession` releases station and accessory allocations. Regression test in `booking-lifecycle.spec.ts` fails without the release.
* `RAZORPAY_ENABLED` flag (default false), `PAYMENT_METHOD_DISABLED` 422, `paymentMethods` on `GET /venues/{id}`. New helper `modules/payments/payment-methods.ts`.
* Migration `0015_upi_manual_confirmation`: `payments.utr`, `payments.note`, unique `(venue_id, utr)` where not null, attention kind `payment_confirmation`.
* New routes: `POST /bookings/{id}/confirm-payment` (`confirmBookingPayment`) and `POST /stations/free-search` (`searchFreeStations`). New error codes `DUPLICATE_UTR` (409) and `PAYMENT_METHOD_DISABLED` (422); frontend `error-messages.ts` has no text for them yet.
* OpenAPI regenerated and copied byte-identically to `frontend/contracts/openapi.json`; frontend `schema.d.ts` still needs `npm run api:generate`.
* Tests: `test/integration/upi-manual-payments.spec.ts` (flag off, UPI creation with case and no gateway order, UTR mandatory and malformed, duplicate UTR, idempotent replay, case resolution on cancel, hold release and expiry, free-stations). Backend unit 156 passed; integration 229 passed, 15 skipped.

# Frontend

# Frontend implementation progress

| Feature | Status | Notes |
|---|---|---|
| FEAT-001 Foundation | done | Tokens, theme, icons, shared UI, API client plus mock, auth, shell, route files |
| FEAT-002 Operations | done | Overview, live floor, calendar/kanban/gantt, attention, bookings, sessions |
| FEAT-003 Customers, memberships, loyalty | done | Rule builder with server preview, consent, ledger |
| FEAT-004 Resources and configuration | done | Catalog CRUD, inventory, maintenance, pricing, hours, settings |
| FEAT-005 Finance, reports, audit | done | Payments, refunds, expenses, daily closing, reports, exports, audit |
| FEAT-006 Integration and release | done with documented gaps | Published OpenAPI adopted, wire adapter, cross-route e2e, audits |

## What is verified (FEAT-006)
* `npm run lint`, `npm run typecheck`, `npm run test` (vitest), `npm run build`, `npm run check:bundle`, `npx playwright test` (all specs).
* `e2e/release.spec.ts`: all 28 routes x light/dark x 1440/820/390 with screenshots in `frontend/e2e/screenshots` (git-ignored), zero console errors, zero failed requests, axe serious/critical clean, no page-level horizontal overflow; keyboard tab order and focus ring; dialog focus trap, Escape, focus restore; theme without flash; runtime token propagation; 401 session expiry; double-click submit creates one record.
* Contract: `src/lib/api/contract.test.ts` (client endpoints vs OpenAPI paths, exact known-drift list) and `src/lib/api/wire/wire.test.ts` (ajv against published schemas).
* Audit: no TODO/FIXME/lorem in src, no hex outside tokens (`check-no-hex`), mock code absent from the production bundle.

## Real-backend readiness
Auth, venue list, catalog CRUD (station types, stations, games, accessories, assets, asset categories, customers, maintenance) are mapped to the published contract. The rest is blocked on the backend or on config mapping: see `BLOCKERS.md` B-004 to B-008. The mock adapter remains dev/test only.

## Continuation checkpoint
1. B-004 done (D-016, `wire/config.ts`). Remaining config gaps are listed in BLOCKERS B-004. `KNOWN_DRIFT` now holds only the B-005 endpoints.
2. When the backend implements planned endpoints, copy its `contracts/openapi.json` to `frontend/contracts/openapi.json`, run `npm run api:generate`, and replace hand-typed zod schemas module by module (planned DTOs in `src/lib/api/schemas.ts`).
3. Run `cd frontend && npm run lint && npm run typecheck && npm run test && npm run build && npm run check:bundle && npx playwright test`.

## Round 2, FEAT-001 (backend independent fixes)
* E2E runs on `next build` + `next start` of a dedicated e2e target (`npm run build:e2e`, dist dir `.next-e2e`, `BMZ_E2E=1`); retries 0; only test-caused aborted prefetches are filtered (DECISIONS D-018). `npx playwright test --repeat-each=5`: 400 passed, 0 failed.
* MFA enrollment in Settings: QR rendered locally, backup codes, verify, show QR again, turn off (D-007, B-009).
* "No venue access" has Sign out. Partial settings publish message survives the post publish reload (D-019).
* Verification: `npm run lint`, `npm run typecheck`, `npm test` (vitest), `npm run build`, `npm run check:bundle`, `npm run check:bundle:e2e`, `npx playwright test --repeat-each=5`.

## Round 2, FEAT-004 (remaining DTO adapters and document screens)
* Contract re-vendored (identical to `bmz-backend/contracts/openapi.json` at the end of the feature), client regenerated.
* Wire mappers for every screen that had a hand typed schema (BLOCKERS B-006 resolved): see TRACEABILITY. Hand typed shapes that the DTOs replaced were removed (`downloadUrl`, `expectedUpi`, `expectedRazorpay`, report types the contract lacks, expense description, plan-level fields the backend stores as rules).
* New screens and panels for invoices, receipts, dues (customer and booking views), invoice settings, report runs and autopay (B-007 resolved).
* Open: B-011 (backend contract schemas forbid fields the services return), B-012 (not run against a live backend), B-009 (MFA endpoints).
* Verification: `cd frontend && npm run lint && npm run typecheck && npm test && npm run build && npx playwright test`.

## Round 2, FEAT-003 (real backend verification, Docker and CI files)
Results of the final runs on this branch (all executed, output counts copied from the runs):
* `npm run lint`: 0 errors (ESLint plus `check-no-hex: ok`). `npm run typecheck`: no errors.
* `npx vitest run`: 43 files, 315 tests passed.
* `npm run build` then `npm run check:bundle`: ok. `npm run build:e2e` then `npm run check:bundle:e2e`: e2e build contains the mock adapter, as expected.
* `npx playwright test --project=chromium` (mock adapter, production build): 82 passed.
* `npx playwright test --project=fullstack` (real backend, both themes): 52 passed, three consecutive runs (4.4, 4.4 and 4.6 minutes), 0 failed, 0 unexpected console errors or failed requests. 51 recorded tests (evidence file) plus the evidence writer. `npm run check:bundle:fullstack`: ok. Screenshots: 112 files in `frontend/docs/fullstack-screenshots` (every route and each workflow, `-light` and `-dark`). Evidence: `frontend/docs/fullstack-evidence.md` (backend HEAD `ead1bcc078d7`, clean tree, backend and frontend contracts both sha256 `e019f31be1c7`).
* Dockerfile: NOT built (no usable container daemon). Replayed by hand on the host in a copy that honours `.dockerignore`: `npm ci` (0 vulnerabilities), `BMZ_STANDALONE=1 npm run build`, `npm run check:bundle` ok, copied `.next/standalone` and `.next/static`, ran `node server.js` as uid 1000 on a glibc host with host Node (not alpine, so native SWC and libc on `node:22-alpine` are unverified): `/login` 200, the image HEALTHCHECK command exits 0, no mock marker in the runtime files. CI workflow: NOT run; parsed with js-yaml only (`jobs: checks, e2e, image, fullstack`).
* What changed in the product: nine fixes found by the real run (D-023), a Venue selector, a walk-in option, the `/mfa/setup` page. What did not: no backend file was edited (the backend is run from a copy, data in `/projects/sandbox/.bmz-fullstack`, outside both repositories).
* Open: B-012 (paths not reachable from the UI), B-013 (Next rewrites fail with ECONNRESET, use a reverse proxy), B-014 (Docker and CI never ran), B-015 (UI gaps: no staff screen, no part payment).
* How to rerun: `cd frontend && npx playwright test --project=fullstack` (needs `bmz-backend/backend/node_modules`, Redis at `REDIS_SERVER_BIN` or `/projects/sandbox/.bmz-tools/redis-7.2.5/src/redis-server`, Chromium). Partial runs overwrite the evidence file with what they ran.


## Review fixes after round 2 (DECISIONS D-025)
* Run on this change: `npm run lint` ok, `npm run typecheck` ok, `npm test` 319 passed (44 files), `npm run build` ok, `npx playwright test --project=chromium` 86 passed, `npx playwright test --project=fullstack` 52 passed in 3.9 minutes (51 recorded tests plus the evidence writer; the evidence file and screenshots were regenerated by that run). `npx playwright test --list` no longer lists fullstack specs.
* Not run: `docker build`, the CI workflow, anything on `node:22-alpine`. A mutation check of the failed-navigation clear in `trackNavigation` made `diagnostics.spec.ts` fail as intended.

## Round 3, FEAT-004 and FEAT-005 (reconciliation, real-backend flows, final run)
Run on this branch (all executed, counts copied from the logs in `.logs/r3-*.log`, no retries):
* `npm run lint` ok, `npm run typecheck` ok, `npx vitest run` 54 files, 380 tests passed, `npm run build` ok, `npm run check:bundle` ok.
* `npx playwright test --project=chromium --retries=0`: 90 passed (2.9 min).
* `npx playwright test --project=fullstack --retries=0`: 69 passed (11.2 min), 68 recorded tests, 0 unexpected console errors or failed requests, 132 screenshots. Evidence: `frontend/docs/fullstack-evidence.md` (backend HEAD b75426c0d13d, contract sha256 c74f63c3a4db both sides).
* Fullstack flows added in `75-flows.spec.ts`: attention resolution as no-show, adjust arrival, UPI and Razorpay via the mock gateway, accessory and part payment with dues, calendar drag, loyalty earn and redeem.
* NOT run: `docker build`, CI workflow, Razorpay, SMTP, S3, KMS.

### Continuation checkpoint
1. Everything for FEAT-004 and FEAT-005 is committed; push is left to the orchestrator.
2. Open: backend `backupRetentionDays` API field (env only), membership `renewalPrice` DTO field, split of consumed and forfeited minutes, owner or accountant sign off of GST settings (DECISIONS D-029), Docker and CI never run (B-014, B-016).

## Round 3 review fixes (DECISIONS D-030)
Run on this branch, logs in `.logs/r3fix-*.log`, no retries: `npm run lint` ok (0 errors, 1 pre-existing unused-variable warning at 802:11), `npm run typecheck` ok, `npx vitest run` 54 files, 381 tests passed, `npx playwright test --project=chromium --retries=0` 90 passed (2.6 min), `npx playwright test --project=fullstack --retries=0` 69 passed (11.4 min). `npm run build` and `check:bundle` were not re-run for this change.
* Changed: password reset page states that email delivery is unverified; wire test that an absent show-up policy yields 10 in the form; showcase help copy; DECISIONS D-026 to D-028 marked superseded; BLOCKERS, TRACEABILITY updated.
* Screenshots regenerated by the run were not committed (byte-level rendering noise only); only `fullstack-evidence.md` was.
* Still open (backend gaps): U-10 retention field, U-3 `renewalPrice`, U-5 consumed vs forfeited split. UNVERIFIED against the real backend: refund `override` flag, cancellation round trip, price-increase block. Docker, CI, Razorpay, SMTP, S3, KMS not run.

## Go-live: forced password change screen
* `/change-password` screen and `auth.changePassword` (client, wire passthrough, mock). Session schema gains optional `mustChangePassword`; reset response gains `expiresAt`. Generated `schema.d.ts` regenerated from the new contract.
* Fixed the unused `before` lint warning in `wire.test.ts`.
* Verified: eslint clean, tsc clean, vitest 56 files / 391 tests passed, `next build` ok.

## Fast ops, UPI confirmation and issue #4 (frontend, task fast-ops-upi)
* Done: two-page walk-in wizard with free-only station dropdown, accessory-linked entries, auto quote and Book; `ConfirmPaymentDialog` with mandatory UTR and optional note (booking detail, bookings list, Attention Needed); bookings list All, Confirmed and Unconfirmed filters with UTR column; Razorpay hidden from the payment list via `paymentMethods` while the code remains; wire adapter, zod schemas, mock and generated client updated for `confirm-payment` and `stations/free-search`; error texts for `DUPLICATE_UTR` and `PAYMENT_METHOD_DISABLED`.
* Tests: vitest (`fast-ops.test.tsx`, wire and mock tests), Playwright mock project (`e2e/fast-ops.spec.ts`, updated `operations`, `financial-policy`), Playwright fullstack specs updated (`50-bookings`, `75-flows`) for the new wizard, UPI confirmation, duplicate UTR and the issue #4 flow.
* Not verified: a real UPI payment (no gateway; the admin confirms by hand).

## One-page pricing and configuration engine (frontend, task fast-ops-upi FEAT-004)
* Done: `/pricing` rebuilt as sections (Time & billing, Stations, Accessories, Games, Bundles notice, Prices grid with hour and 30-minute boxes, Loyalty, Plans link) with an anchored nav and a sticky publish column. Stations, Accessories, Games and Loyalty screens gained an `embedded` prop and are reused inside the page. No backend change.
* Tests: vitest `PricingScreen.test.tsx`; Playwright mock `e2e/pricing-page.spec.ts`; fullstack test appended to `30-config.spec.ts` (grid price survives publish and reload).
* Gaps: see D-033 (1.5h composition, per-station prices, accessory limit and prices, loyalty pools, bundles).

## Fast ops UI pass and final run (frontend, task fast-ops-upi FEAT-005)
* Done: unslop polish pass (DECISIONS D-034): weights 400 and 500 only on the touched screens, wizard step pills use a nested radius. Docs: GO_LIVE section I, DECISIONS, TEST_REPORT, traceability, SECURITY_CONTROLS.
* Verified: see TEST_REPORT.md "Fast ops final run".

### Continuation checkpoint (fast-ops-upi)
1. All five features are committed on `feat/fast-ops-upi`; push and PR are left to the orchestrator.
2. Open pricing page gaps (D-033, BLOCKERS B-017), all needing backend fields and an owner decision: bundles, per-station prices, accessory limit per booking, accessory and game own prices, loyalty pools (normal and GTA 6, monthly repeat caps, excluded station types), 1.5h composition (1 hour plus 30 minute price).
3. Open: the brief asked for a 24 hour UPI hold; the implemented hold runs to the booked start (ADR-017). Autopay renewal is not gated by `RAZORPAY_ENABLED`. A real UPI payment, Docker build, CI, Razorpay, SMTP, S3 and KMS were never exercised.

## Simulator pricing round (task sim-pricing-round)
* Done: FEAT-001 backend pricing (bundles, per-station prices, own/addon modes, max accessories, 1.5h composition, loyalty pools, migration 0016), FEAT-002 backend payments and memberships (late UTR outcome, membership UPI confirm, autopay off, expiry reminders, e2e Razorpay flag, migration 0017), FEAT-003 frontend (pricing page, wizard, memberships, attention). Docs: DECISIONS D-036, GO_LIVE section J, TEST_REPORT, BLOCKERS B-017 resolved. OpenAPI regenerated (148 operations) and copied to the frontend.

### Continuation checkpoint (sim-pricing-round)
1. All work is committed on `feat/fast-ops-upi`; nothing is pushed.
2. Next: the owner runs browser testing (Playwright `chromium` and `fullstack` were not run). Update screenshots only if differences are real.
3. Open small items: no drizzle snapshots for 0016 and 0017 (run `drizzle-kit generate` if wanted); bundle lines are not in the tariff editor; pool hours are whole numbers in the UI; membership benefits see only the first accessory; `wire.test.ts` validates only published kinds.
4. Still never exercised: real UPI payment, Docker build, CI, Razorpay, SMTP, S3 and KMS.

### Functional audit (root-cause-audit, FEAT-003)
Full stack driven in Playwright against the real backend, including customer-web: fullstack 75/75, mock e2e 95/95, all backend suites green. Ten defects fixed with regression tests; report in `docs/AUDIT_REPORT.md`, open gaps in BLOCKERS B-018.
