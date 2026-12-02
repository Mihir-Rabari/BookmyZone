# Implementation progress

Last updated: 2026-12-02 (end of FEAT-001). Branch: `docs/backend-architecture-and-rules` (worktree `/projects/sandbox/bmz-backend`). Nothing is pushed.

## Published contract
**OpenAPI: `contracts/openapi.json`** (OpenAPI 3.1.0, committed). Regenerate with `cd backend && npm run openapi:generate`; CI drift check: `npm run openapi:check`. It lists 120 operations: 6 implemented and 114 planned (marked `x-implementation-status: planned`, `x-required-permission`; each answers 501 `NOT_IMPLEMENTED` after authorization). Better Auth endpoints under `/api/auth/*` are not duplicated in the file (use the Better Auth client). Error envelope schema is `ErrorEnvelopeDto`.

## Feature status

| Feature | Status |
|---|---|
| FEAT-001 Foundation | **Completed.** Verification evidence in TEST_REPORT.md |
| FEAT-002 Booking core | Not started |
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

## Not done in FEAT-001 (explicit gaps)
- Password reset and invitation emails (BLOCKERS B-003).
- Idempotency-Key and expectedVersion enforcement (tables and contract exist; middleware is FEAT-002).
- Docker image, compose stack and CI workflow have never run (B-001).
- Concurrency, e2e and acceptance suites do not exist yet. Traceability shows 10 rows Verified and the rest Partial/Planned/Deferred/Blocked; no booking behaviour is claimed.
- Backup-code/recovery flows for TOTP and account lockout beyond Better Auth defaults are not hardened.

## Continuation checkpoint (exact next steps)
Start FEAT-002 from commit following this file's commit on `docs/backend-architecture-and-rules`. Prerequisites in a fresh shell: `cd backend && npm ci`; Redis binary at `/projects/sandbox/.bmz-tools/redis-7.2.5/src/redis-server` (rebuild with `scripts/build-redis.sh` or set `REDIS_SERVER_BIN`); run suites with `npm run test:integration` (starts real PostgreSQL as uid 1000 when root).

1. **Cross-cutting first** (`src/common/`): idempotency interceptor/service on `idempotency_keys` (scope org+actor+route+key, request hash, replay returns stored response, mismatch gives 409 `IDEMPOTENCY_MISMATCH`); `expectedVersion` helper returning 409 `VERSION_CONFLICT`; cursor pagination helper `{items,nextCursor}`; a transaction helper with bounded retry on SQLSTATE 40001/40P01; `AuditService.record(..., tx)` in every mutation.
2. **Catalog CRUD** under `src/modules/{station-types,stations,games,accessories,assets,inventory,maintenance,customers}/`: for each, dto/controller/service/repository/tests; delete the matching rows from `src/contracts/planned-routes.ts` (the `RESOURCES` table drives the generic CRUD manifest; remove the resource entry when its real controller exists) and use the same `@RequirePermission` values. Default membership plan auto-assignment at customer creation is FEAT-003 (hook point: `CustomersService.create` transaction).
3. **Policies/pricing/schedule versions** (`policy_versions`, `weekly_hours`, `schedule_exceptions`, `tariff_*`): immutable inserts, preview of affected bookings, `config:write` (already step-up protected).
4. **Pricing engine** (pure functions, unit tests first): integer paise, precedence game > accessory > station, add-ons stack, missing price gives 422 `PRICE_MISSING`, monotonic duration check, quote snapshot into `quotes`/`quote_lines`.
5. **Availability + booking allocation**: transaction inserts booking, `station_allocations` (exclusion constraint violation 23P01 maps to 409 `STATION_CONFLICT`), accessory stock via `SELECT ... FOR UPDATE` on accessory rows in UUID order and endpoint sweep, holds `min(created+10min, start)`, lead-time 10 min with staff walk-in exception. Write `test/concurrency/` tests: 20 simultaneous same-station requests (expect 1 success, 19 `STATION_CONFLICT`), 20 distinct feasible, stock N, Redis down.
6. **Shift, check-in, adjust-arrival, sessions, show-up expiry, attention cases, cancellation preview/cancel, no-show** per state-machines.md; shift max one (unique index `booking_shifts_one_success_uq` already enforces it).
7. Regenerate `contracts/openapi.json`, update REQUIREMENTS_TRACEABILITY.md rows (BK, AC, GM, PR, SU, SH, CF, AU, B*, O01-O03) only with passing test names, append measured results to TEST_REPORT.md, update this file, commit.

Facts a continuing engineer needs:
- Venue-scoped routes always receive `req.venue` (id, orgId, timezone, currency) and `req.principal` from `AdminAuthGuard`; never read `venueId` from request bodies.
- `req.rawBody` is captured for JSON requests (needed for webhook signatures in FEAT-003; the webhook route must be `@Public()` and excluded from the `/api/v1/admin` prefix in `app.factory.ts`).
- Better Auth is mounted before body parsing; do not add body parsers ahead of it.
- Test helper `seedTenant(h, label, users)` creates an org with two venues and admins; `Client` keeps cookies. New integration files should create their own harness so databases stay isolated.
- Drizzle `bigint({mode:'number'})` is used for money; convert to/from API strings at the DTO boundary.
