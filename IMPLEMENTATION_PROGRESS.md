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

## Continuation checkpoint (exact next steps for FEAT-005)
Prerequisites in a fresh shell: `cd backend && npm ci`; Redis at `/projects/sandbox/.bmz-tools/redis-7.2.5/src/redis-server` (or `REDIS_SERVER_BIN`); for the backup tests set `PG_BIN_DIR=/projects/sandbox/.bmz-tools/pg17bin` (rebuild with `scripts/build-pgtools.sh`). Put `backend/node_modules/.bin` on PATH when calling `node scripts/with-services.mjs vitest ...` directly. Run suites in the foreground with long timeouts.

1. FEAT-005 is E2E, acceptance and final verification. `npm run test:e2e` still exits 1 on purpose; replace it with an API-level suite (no admin frontend exists in this repo) that drives login with MFA, catalog and pricing setup, booking, payment webhook, check-in, session, cancellation/refund, closing, report, export and staff flows through HTTP only, against `with-services.mjs`.
2. Walk REQUIREMENTS_TRACEABILITY.md: every Partial/Blocked/Planned row needs either a passing named test or an honest note. Rows still Partial after FEAT-004: O04, O06, O07, O08, A-20, A-24, A-27, A-38 and the ones listed under FEAT-003.
3. Fill FINAL_VERIFICATION.md only with commands that were run. Docker, CI and AWS remain unexecuted unless a runtime appears.
4. Do not touch Gamezone or bmz-frontend.

Facts a continuing engineer needs:
- Venue-scoped routes always receive `req.venue` (id, orgId, timezone, currency) and `req.principal` from `AdminAuthGuard`; never read `venueId` from request bodies.
- Inside a transaction use only the `tx` handle (pool of 20; a second connection inside a transaction deadlocks under 20 concurrent requests). Lock order: accessory (NO KEY UPDATE) then station (NO KEY UPDATE); never take `FOR UPDATE` on a row that child inserts reference.
- `req.rawBody` is captured for JSON requests (needed for webhook signatures in FEAT-003).
- Better Auth is mounted before body parsing; do not add body parsers ahead of it.
- Test helpers: `test/helpers/test-app.ts` (`startHarness`, `seedTenant`, `Client`) and `test/helpers/fixture.ts` (`createFixture`: tenant, admin and staff clients, station type, stations, customer, tariff; `quote`, `book`, `bookAt`, `slot(hoursAhead)`). Freeze time with `h.app.get(ClockService).freeze(date)` and always `freeze(null)` afterwards.
- Drizzle `bigint({mode:'number'})` is used for money; convert to/from API strings at the boundary.
- FEAT-003 helpers: `test/helpers/benefits.ts` (`seedGrant`, `grantBalance`, `days`). Mock gateway in tests: `h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider` (`simulatePayment`, `signWebhook`, `failRefunds`). Webhook tests post raw JSON to `/api/v1/webhooks/razorpay` with `x-razorpay-signature` and `x-razorpay-event-id`.
- Lock order: booking, then payment/order rows, then customer row, then reward grants ordered by (expires_at, id). All row locks are FOR NO KEY UPDATE (ADR-014). `IdempotencyService.respond(req, res, body, status, work)` is the controller helper for idempotent mutations.
- `BookingsService.confirmPendingPayment` is called only by `PaymentsService.capture`; quotes carry `policyVersions.{membershipVersionIds, benefitVersionIds, loyaltyVersionIds}` and `resourceSnapshot.{rewardMinutes, benefitPayableMinor}`.
