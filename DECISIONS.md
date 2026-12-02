# Decisions (ADRs)

Format: context, decision, consequences. Business policies that the specification marks as pending are listed in section "Open policy decisions" and are **not** silently decided in code.

## ADR-001 Database toolkit: Drizzle ORM + drizzle-kit
- **Context.** README requires exactly one toolkit chosen by ADR; Drizzle is preferred by the specification. The schema needs PostgreSQL features (exclusion constraints, partial/expression unique indexes, triggers, composite FKs).
- **Decision.** Drizzle ORM 0.45 with drizzle-kit 0.31 (`backend/src/db/schema/*.ts`, migrations in `backend/drizzle/`). Prisma is not installed.
- **Consequences.** drizzle-kit cannot express `EXCLUDE USING gist`, triggers or `CREATE EXTENSION`. These live in two hand-written custom migrations: `0000_extensions.sql` (btree_gist) and `0002_constraints_and_triggers.sql` (station overlap exclusion, append-only triggers, state guards). `0001_domain_schema.sql` is generated and never edited by hand. Until the first release `scripts/regen-migrations.sh` regenerates the set; afterwards migrations are additive only (`npm run db:generate`). Migrations run under a PostgreSQL advisory lock (`src/db/migrate.ts`).

## ADR-002 Test runner: Vitest with SWC
- **Context.** engineering-standards.md allows Jest or Vitest. Nest needs decorator metadata at test time.
- **Decision.** Vitest 5 with `unplugin-swc` (legacy decorators + decorator metadata). Four configs: unit, integration, concurrency (and e2e later with Playwright). Integration and concurrency suites run through `scripts/with-services.mjs`, which starts a real PostgreSQL and a real Redis, exports `DATABASE_URL`, `PG_ADMIN_URL`, `REDIS_URL`, and tears them down. Each test file creates its own isolated database on that server and runs the real migrations.
- **Consequences.** SQLite is never substituted. Test files run serially (`fileParallelism: false`) for integration to keep shared Redis counters predictable.

## ADR-003 Better Auth integration with NestJS
- **Decision.** Better Auth 1.7.29 is created in `modules/auth/auth.factory.ts` with the Drizzle adapter (`provider: 'pg'`) and mounted as an Express handler on `/api/auth/*splat` before body parsing (`app.factory.ts`), using `toNodeHandler`. Nest guards run for all other routes only.
- Tables are mapped to `auth_user`, `auth_session`, `auth_account`, `auth_verification`, `auth_two_factor` with uuid ids (`advanced.database.generateId: 'uuid'`). One extra table, `auth_step_up`, stores TOTP step-up evidence (see ADR-004). Column shapes follow the pinned plugin schema (including `failed_verification_count` and `locked_until`).
- Public sign-up is disabled (`emailAndPassword.disableSignUp`). Admins are created only by `AdminBootstrapService` (CLI `npm run bootstrap:admin`, later an invitation flow). The password is supplied by the operator at run time; there is no seeded credential. The service uses Better Auth's `internalAdapter` and `password.hash` (no custom cryptography).
- Cookie settings: prefix `bmz`, HttpOnly, SameSite=Lax, Secure in production, no cookie cache so revocation applies immediately, 8 h session by default. Trusted origins are an explicit list; wildcards are rejected by config validation. No CORS is enabled (same-origin reverse proxy is the supported topology).
- Better Auth's own rate limiter is on (memory store) with custom rules: sign-in 5/min, TOTP verification 10/min, default 100/min. It cannot be disabled in production.
- **Consequences.** Better Auth endpoints are documented by Better Auth and are not duplicated in `contracts/openapi.json`. Password reset is inert until an email provider exists (BLOCKERS B-003).

## ADR-004 MFA policy and step-up
- **Decision.** `mfaRequired = NODE_ENV === 'production' || REQUIRE_ADMIN_MFA`; it cannot be switched off in production. When required, a session whose user has `twoFactorEnabled = false` can reach only `/api/auth/*` (to enroll); every admin route, including `/me`, answers `401 MFA_REQUIRED {reason: enrollment_required}`. Better Auth issues no session for a 2FA-enabled user until the code is verified, so an existing session implies MFA for that sign-in. The `/two-factor/disable` endpoint answers 403 while MFA is mandatory.
- **Step-up.** Permissions `refund:create`, `config:write`, `export:create`, `staff:manage` additionally need a TOTP verification on the current session within `STEP_UP_TTL_SECONDS` (default 300). A successful `/two-factor/verify-totp` (including the one that completes sign-in) writes an `auth_step_up` row. Otherwise the response is `401 MFA_REQUIRED {reason: step_up_required}`. Step-up applies only when MFA is required (production or opt-in), so developers can run without TOTP locally.
- **Open.** Backup-code and recovery flows are Better Auth defaults and have not been hardened or tested beyond enrollment (FEAT-005 security review).

## ADR-005 Authorization model: deny by default, 404 for out-of-scope
- Global guards (`RateLimitGuard`, `AdminAuthGuard`). A route must be `@Public()`, `@AuthenticatedOnly()` or declare `@RequirePermission(p)` on a `:venueId` path; anything else answers 403 (fail closed).
- Roles are `org_admin` (every venue of an organization), `venue_admin` and `staff` (one venue). No staff hierarchy or payroll (admin-v1-amendment.md). The permission matrix is data in `modules/auth/rbac.ts`. `staff` cannot refund, change configuration, export, read audit or manage access.
- Unknown venue and out-of-scope venue return the same `404 NOT_FOUND` body so tenant existence is not disclosed. Cookie-authenticated mutations must carry a trusted `Origin` (or `Referer`); otherwise 403.
- `admin_access.venue_id IS NULL` means organization-wide and is only valid for `org_admin` (CHECK constraint).

## ADR-006 API contract first: planned routes are real, guarded 501 routes
- **Decision.** `src/contracts/planned-routes.ts` lists every planned admin route (about 114) with request/response schemas, permission, idempotency requirement and owning feature. `planned.controller.ts` registers them as real Nest routes behind the same guards and answers `501 NOT_IMPLEMENTED` once authorized. `npm run openapi:generate` writes `contracts/openapi.json` (OpenAPI 3.1.0, stable key order); `npm run openapi:check` fails if it is stale. The frontend workstream consumes this file.
- **Consequences.** When a feature implements a route it adds a real controller and deletes the manifest row; the OpenAPI operation then loses `x-implementation-status: planned`. Request schemas are the contract; real DTO classes must match them (contract tests in the owning feature).
- The `/api/v1/webhooks/razorpay` route (public, signature verified) is not yet published; it lands with FEAT-003.

## ADR-007 Real infrastructure in a container-less sandbox
- Docker is unusable here (podman without conmon). PostgreSQL 17 comes from the `embedded-postgres` npm binaries (`@embedded-postgres/linux-x64`, real server processes started by `with-services.mjs`; PostgreSQL refuses to run as root, so the script drops to uid 1000/gid 1001 when started as root; override with `PG_RUN_UID`/`PG_RUN_GID`). Redis 7.2.5 is built from source with `scripts/build-redis.sh`; `REDIS_SERVER_BIN` or a `redis-server` on PATH also work. In a normal CI runner both run as an ordinary user.
- Production target remains RDS PostgreSQL and ElastiCache; local versions are close but not identical (no claim of parity).
- Redis usage: shared API rate-limit counter only (so far). Every Redis call returns `null` on failure and callers fall back to PostgreSQL-safe or in-process behaviour. Redis can never grant a booking or authorization decision.

## ADR-008 Data model conventions
- UUID primary keys; `created_at`/`updated_at` timestamptz; `version bigint` for optimistic concurrency; integer minor units as `bigint` (Drizzle `mode: 'number'`, safe below 2^53 paise; API sends strings); currency `char(3)`.
- Tenant integrity: every venue-scoped table has `venue_id` and a unique `(venue_id, id)`; child tables reference parents with composite FKs `(venue_id, parent_id)`, so cross-venue references are rejected by PostgreSQL (verified in `migrations.spec.ts`). Top-level tables also carry `org_id` with FK `(org_id, venue_id) -> venues(org_id, id)`. Tables with a venue id but no org id (allocations, quote lines, and similar) inherit the org through their parent.
- Archive with `deleted_at/deleted_by`; uniqueness of names/labels is partial (`WHERE deleted_at IS NULL`).
- Append-only enforcement by trigger (`bmz_forbid_mutation`) on: audit_events, benefit_ledger, booking_shifts, booking_adjustments, quotes, quote_lines, policy_versions, tariff_versions, tariff_lines, membership_versions, membership_rules, loyalty_versions, invoices, invoice_lines, daily_closings. Terminal-state guards on booking_holds and reward_reservations.
- Station exclusivity: `EXCLUDE USING gist (station_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&) WHERE (active)` on `station_allocations`, shared by bookings and maintenance windows.
- Accessory stock cannot be an exclusion constraint; FEAT-002 enforces it by locking accessory rows in stable UUID order and sweeping interval endpoints.
- `payments`, `refunds`, `payment_orders` are not trigger-immutable because their `state` evolves; their financial amounts and provider ids are immutable by service contract (FEAT-003 adds column-level guards).
- `audit_events.org_id` is nullable for platform-level events (failed sign-in of unknown identity). Failed sign-ins store only a truncated SHA-256 of the email, never the address or password.

## ADR-009 Error handling
- One filter (`AllExceptionsFilter`) maps everything to `{code, message, fieldErrors?, correlationId, details?}`. Codes and statuses are frozen in `common/errors/catalog.ts` and unit-tested against error-catalog.md. `NOT_IMPLEMENTED` (501) is an addition used only by planned routes; unknown errors become `INTERNAL_ERROR` 500 with only the correlation id. Correlation id is taken from a safe `x-correlation-id` request header or generated, and echoed in the response header and logs.
- Validation: global `ValidationPipe` with `whitelist` and `forbidNonWhitelisted` (mass-assignment protection), mapped to `INVALID_INPUT` with `fieldErrors`.

## ADR-010 Versions and runtime
- Node 22.23 (engines `>=22.12` for `require(esm)`, needed because Better Auth is ESM-only while Nest compiles to CommonJS via `module: node20`). TypeScript 6.0.3 strict (`noUncheckedIndexedAccess`, `noImplicitOverride`). NestJS 12.6.3, Express 5. Versions are pinned by `package-lock.json`.

## ADR-011 Booking core (FEAT-002)
- **Contract-first routes.** `contracts`/`planned-routes.ts` is the single manifest (`ALL_ROUTES`). Implemented routes take permission, summary, parameters, schemas and the Idempotency-Key header from it through the `@Doc(operationId)` decorator; only entries not delivered yet stay in `PLANNED_ROUTES` and answer 501. Catalog resources use one generic service with one real controller class per resource (`catalog.controller.ts`) instead of nine near-identical modules.
- **PostgreSQL is the only allocation guard.** Station overlap is decided by the `station_allocations` exclusion constraint (23P01 becomes 409 `STATION_CONFLICT`). Accessory stock is decided under a `FOR NO KEY UPDATE` lock on the accessory row with a peak-usage sweep over the whole interval (maintenance quantity included). Lock order is always accessory, then station; both locks are `NO KEY UPDATE` so foreign-key `KEY SHARE` locks never deadlock against them (a measured defect, see TEST_REPORT.md). Redis is not used on the booking path at all; "Redis down" tests prove independence.
- **Idempotency** (`IdempotencyService`): the key row is inserted in the same transaction as the mutation. Concurrent same-key requests serialize on the unique index and the loser replays the stored status/body; a different payload hash gives 409 `IDEMPOTENCY_MISMATCH`; a rolled-back mutation leaves no key. Scope is (organization, actor, method + concrete path, key); keys live 24 h. Required on every route the manifest marks idempotent.
- **expectedVersion** is enforced by `assertVersion` after the row is locked (409 `VERSION_CONFLICT` with `details.currentVersion`); catalog PATCH uses the same check.
- **Transactions**: `TxService.run` retries SQLSTATE 40001 and 40P01 up to 4 times. All reads inside a transaction use the transaction handle (the pool has 20 connections; a second connection inside a transaction would deadlock under 20 concurrent requests).
- **Show-up expiry and check-in** are serialized by the booking row lock. The check-in route first runs `expireShowupIfDue` in its own committed transaction (so the release survives the 422), then the main transaction re-checks. A job (FEAT-004) calls `sweepShowups`; correctness does not depend on a job having run. Holds expire lazily the same way (`expireDueHolds` at the start of every booking creation) and from a job.
- **Defaults chosen where the owner has not decided** (all stored as versioned policy payloads, overridable per venue): slot interval 15 min, online lead time 10 min, horizon 60 days, grace 15 min, hold 10 min, shift search horizon 72 h, cancellation mode `none`. Slot alignment uses epoch minutes modulo the interval (valid for intervals that divide 30). Walk-in (`walkIn: true`, any admin) skips lead time and alignment but cannot start more than 5 minutes in the past. Check-in opens at the scheduled start (earlier gives 422 `INVALID_TRANSITION`). No-show is allowed only after the show-up deadline. Without a published schedule the venue is treated as always open. Early session completion does not release the unused remainder of the allocation. Pricing is evaluated with the tariff version effective when the quote is created and the quote lives 15 minutes.
- **Cash bookings** are `confirmed` immediately; UPI/Razorpay bookings are `pending_payment` with a hold. Recording the payment row and confirming a pending booking on capture belong to FEAT-003 (`BookingsService.confirmPendingPayment` is the tested hook; it refuses expired holds with `HOLD_EXPIRED` and non-pending states with `PAYMENT_STATE_CONFLICT`).
- **Cancellation previews** are stored (`cancellation_previews`, migration 0003, additive) and bound to the booking version and a 10 minute expiry, so cancel cannot apply a stale fee. Fee and refund use captured payments (none exist before FEAT-003, so they are 0 today); the math is unit tested.
- **Configuration versions**: each publish takes an advisory lock per venue and kind, requires `expectedVersion` equal to the latest version number (0 for the first), and inserts immutable rows. A schedule that would put existing bookings outside opening hours needs `resolution.acknowledgeExistingBookings`; those bookings stay untouched (grandfathered). Pricing publishes validate monotonic prices and integer paise.
- **Staff access routes** (`/staff`) stay 501 and moved to FEAT-004: inviting staff needs the email provider that does not exist (BLOCKERS B-003), and listing/updating them alone would leave the feature half-usable.

## Open policy decisions (not decided in code)
These are named in the specification as pending. The planned defaults in final-business-policies.md are "proposed" and remain so until the owner approves them. Each owning feature must put the chosen value behind versioned configuration, not constants.

| Topic | Source | Planned handling |
|---|---|---|
| Billing rounding/increments for reserved duration | amendment, FR section 19 | Config field; quote stores the rule used. No default constant. |
| Show-up deadline `min(start+grace, end)`; grace initial 10 min | final-business-policies (proposed) | Config `showup.graceMinutes` (0 allowed); formula implemented but flagged "proposed" in code/docs until approved. |
| Pending-payment hold expiry `min(created+10min, start)`; active hold limit per actor | proposed | Config; limit unset until decided. |
| Cancellation deadline, fee basis for partially paid bookings, mandate eligibility | proposed | Config fields; refuse (422) when not configured rather than guess. |
| Refund override authority | proposed: admin + MFA step-up + reason | Implemented through `refund:create` + step-up; no separate override role. |
| Loyalty window anchoring (first eligible credit) and earliest-expiry-first reservation | membership-rule-engine (proposed) | Implemented as configuration-selectable; default awaits approval. |
| Retention (30-day backups), delivery channel for daily reports | proposed | FEAT-004 config. |
| Reward coverage for add-ons, cross-resource redemption monetary rule | amendment | Config per program version. |
