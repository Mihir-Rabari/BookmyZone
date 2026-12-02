# Implementation progress

Last updated: 2026-12-02 (end of FEAT-002). Branch: `docs/backend-architecture-and-rules` (worktree `/projects/sandbox/bmz-backend`). Nothing is pushed.

## Published contract
**OpenAPI: `contracts/openapi.json`** (OpenAPI 3.1.0, committed). Regenerate with `cd backend && npm run openapi:generate`; CI drift check: `npm run openapi:check`. It lists 120 operations: 79 implemented and 41 planned (marked `x-implementation-status: planned`, `x-required-permission`; each answers 501 `NOT_IMPLEMENTED` after authorization). Planned: memberships, loyalty, payments, refunds, daily closing, expenses (FEAT-003); reports, exports, calendar, jobs/backups status, `/staff` (FEAT-004). Better Auth endpoints under `/api/auth/*` are not duplicated in the file (use the Better Auth client). Error envelope schema is `ErrorEnvelopeDto`.

## Feature status

| Feature | Status |
|---|---|
| FEAT-001 Foundation | **Completed.** Verification evidence in TEST_REPORT.md |
| FEAT-002 Booking core | **Completed.** Evidence and measured concurrency results in TEST_REPORT.md; traceability rows updated only where a named test passed |
| FEAT-003 Memberships, loyalty, payments | Not started |
| FEAT-004 Jobs, reports, backups, CI/Docker verification | Not started (Dockerfile, compose, CI workflow already drafted, unexecuted) |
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

## Not done in FEAT-002 (explicit gaps)
- No payment rows exist: cash bookings are confirmed without a recorded payment; UPI/Razorpay bookings stay `pending_payment` until FEAT-003 calls `BookingsService.confirmPendingPayment`. Cancellation previews therefore compute fee/refund from captured payments (always 0 today). No-show forfeiture, reward reservation/release/forfeiture and earning are FEAT-003 (responses say so explicitly).
- Quote `rewardSelection` returns 501 until FEAT-003.
- Show-up sweep and hold expiry exist as service methods (`BookingChangesService.sweepShowups`, `BookingsService.expireDueHolds`) and run lazily; no scheduler calls them yet (FEAT-004).
- `/staff` routes stay 501 (BLOCKERS B-008). `GET /calendar` is FEAT-004.
- Untested at HTTP level: schedule exceptions, availability search under opening hours, asset CRUD, per-customer booking history, premium (own/addon) game pricing end to end (unit-tested only). See Partial rows in REQUIREMENTS_TRACEABILITY.md.
- Early session completion keeps the unused remainder of the allocation (no early release policy decided).

## Not done in FEAT-001 (still open)
- Password reset and invitation emails (BLOCKERS B-003).
- Docker image, compose stack and CI workflow have never run (B-001).
- E2E and acceptance suites do not exist yet.
- Backup-code/recovery flows for TOTP and account lockout beyond Better Auth defaults are not hardened.

## Continuation checkpoint (exact next steps for FEAT-003)
Prerequisites in a fresh shell: `cd backend && npm ci`; Redis binary at `/projects/sandbox/.bmz-tools/redis-7.2.5/src/redis-server` (rebuild with `scripts/build-redis.sh` or set `REDIS_SERVER_BIN`); run suites with `npm run test:unit | test:integration | test:concurrency` (they start real PostgreSQL as uid 1000 when root). Always run a suite in the foreground with a long timeout; do not `pkill -f` patterns that match your own shell.

1. Payments: create `src/modules/payments` using `IdempotencyService.run(req, body, tx => ...)` (see the `idempotent()` helper in `bookings.controller.ts`) and `@Doc('createPaymentOrder')` etc. A route leaves the 501 placeholder controller through the filter at the bottom of `contracts/planned-routes.ts` (`PLANNED_ROUTES` currently drops every entry whose `plannedIn` is `'FEAT-002'`); extend that filter as FEAT-003 routes ship so a route is never served twice.
2. On payment capture inside the same transaction call `BookingsService.confirmPendingPayment(tx, venue, bookingId)` (locks the booking, converts the hold exactly once, refuses expired holds). Cash booking creation must write a captured cash payment in `BookingsService.create` (hook point after `allocate`). Cancellation: `previewCancellation` already sums captured payments and prior refunds; add refund creation in `cancel`.
3. No-show forfeiture ledger entry, reward reservation at quote/booking, release on cancel/hold expiry, consume on completion (`BookingChangesService.completeSession` returns a `ledger` placeholder), earn on paid reserved minutes only after completion. Membership validity must cover the shifted/adjusted interval: `BookingChangesService.shift` and `adjustArrival` call `BookingContextService.validate`; add the membership check there.
4. Default membership plan auto-assignment hook: `CatalogService.create` for slug `customers` (inside its transaction).
5. Webhook route must be `@Public()` and excluded from the `/api/v1/admin` prefix in `app.factory.ts`; `req.rawBody` is available.
6. Update REQUIREMENTS_TRACEABILITY.md only with passing tests, append measured results to TEST_REPORT.md, regenerate `contracts/openapi.json`, commit.

Facts a continuing engineer needs:
- Venue-scoped routes always receive `req.venue` (id, orgId, timezone, currency) and `req.principal` from `AdminAuthGuard`; never read `venueId` from request bodies.
- Inside a transaction use only the `tx` handle (pool of 20; a second connection inside a transaction deadlocks under 20 concurrent requests). Lock order: accessory (NO KEY UPDATE) then station (NO KEY UPDATE); never take `FOR UPDATE` on a row that child inserts reference.
- `req.rawBody` is captured for JSON requests (needed for webhook signatures in FEAT-003).
- Better Auth is mounted before body parsing; do not add body parsers ahead of it.
- Test helpers: `test/helpers/test-app.ts` (`startHarness`, `seedTenant`, `Client`) and `test/helpers/fixture.ts` (`createFixture`: tenant, admin and staff clients, station type, stations, customer, tariff; `quote`, `book`, `bookAt`, `slot(hoursAhead)`). Freeze time with `h.app.get(ClockService).freeze(date)` and always `freeze(null)` afterwards.
- Drizzle `bigint({mode:'number'})` is used for money; convert to/from API strings at the boundary.
