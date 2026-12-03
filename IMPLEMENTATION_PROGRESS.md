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
