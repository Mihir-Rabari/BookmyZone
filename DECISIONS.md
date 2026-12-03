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

## ADR-012 Membership rule engine and reward ledger (FEAT-003)
- Rules are a declarative AST (`all`/`any`/`not`, `eq`/`in`/`range`, local `window`), validated for depth (6) and node count (50); effects are typed per rule kind. No executable code. `included` effects are rejected (BLOCKERS B-010).
- **Access gate first.** A context is restricted when some current plan version holds an exclusive `grant` rule matching it; the allowed plan set is the plans whose held version has a matching grant. An explicit `deny` in any held membership overlapping the interval wins. The membership must cover the whole interval (start and end), otherwise `MEMBERSHIP_INTERVAL_INVALID`. Discounts and rewards run only after the gate passes.
- **Benefits.** Per line: lowest matching special tariff (only if below the charge), then the sum of fixed discounts (capped), then summed percentage (capped at 100%) on the remainder, rounded half-up once per line.
- **Stacking.** Candidates are every membership alone plus one combination of all stackable memberships. Lowest payable wins, then lower plan priority, then smallest version-id key. A non-stackable plan never joins a stack. The trace records candidates and the choice.
- **Reward ledger.** `benefit_ledger` is append-only; a grant's balance is the sum of its deltas (earn +, reserve -, release +, expire -remaining, adjust +-; consume and forfeit are 0-delta audit entries). All mutations lock the customer's grants in the single order (expires_at, id) with FOR NO KEY UPDATE, and trigger `benefit_ledger_no_overspend` (migration 0005) re-checks the balance under the same lock. Reservation picks earliest expiry first among grants that remain valid through the END of the interval. Release after a grant expired does not revive minutes (release +m then expire -m). Completion consumes the existing reservation.
- **Earning** happens only in `completeSession`, on reserved minus redeemed minutes, once per booking and program (ledger idempotency marker `earn-credit:<booking>:<source>`). Windows anchor at the first credit and never overlap (a credit at `windowEnd` opens a new window); repeatable programs issue floor(total/threshold) rewards, others one per window. The customer row is locked so windows cannot overlap under concurrency. Loyalty version ids and held membership versions are snapshotted on the quote, so history is preserved.
- Program `predicate` governs earning eligibility; `coverage` (`games`/`accessories`/`stations`, `all` or id lists) governs redemption. Reward value is applied proportionally to every line after membership benefits.
- Plan and program edits create a new immutable version; customers keep the version they bought. Only the latest version of a plan can be sold.
- Alternatives rejected: storing a mutable balance column (cannot audit, races), advisory locks only (no database-level guarantee).

## ADR-013 Payments (FEAT-003)
- Port `PaymentProvider` with a deterministic in-process mock and a test-key-only Razorpay adapter. UPI via the gateway is a Razorpay payment (`payments.method` = `upi` when the gateway reports it). `PAYMENT_PROVIDER=mock` in production disables gateway routes (503 DEPENDENCY_UNAVAILABLE) because its secrets are public; cash still works.
- Orders are always built from the authoritative quote or membership price; clients never send amounts. Capture (verify, webhook, reconcile) is one function under the order row lock, with a unique index on `providerPaymentId`, so every path has the same single effect. Late or duplicate captures keep the money record and open a `payment_mismatch` attention case instead of confirming a booking or crediting twice.
- Webhook: public route `POST /api/v1/webhooks/razorpay` outside `/admin`, HMAC over the raw body (constant-time), authenticity before any state, event id uniqueness in `webhook_events` inside the processing transaction (concurrent duplicates serialize on the unique index), amount/currency/order validated against our order, always 200 for authentic events.
- Refunds lock the payment (FOR NO KEY UPDATE), cap at captured minus non-failed refunds, and the explicit route requires `refund:create` (step-up where MFA is enforced), a reason and `expectedVersion`. Cancellation refunds use the preview's fee snapshot and idempotency key `cancel:<booking>:<payment>`. A gateway failure rolls the whole request back so it can be retried with the same Idempotency-Key.
- Daily closing: `expectedVersion` is the revision number being created; every close is a new append-only row, revisions need a reason; `daily_closings` check was relaxed to allow a negative expected cash (migration 0004).

## ADR-014 Lock ordering in FEAT-003
Booking row (NO KEY UPDATE) -> payment/order rows -> customer row -> reward grants ordered by (expires_at, id). Quote creation and booking allocation keep the FEAT-002 order (accessory, station) before grants. Row locks use FOR NO KEY UPDATE everywhere so foreign-key share locks from child inserts never conflict (ADR-011 lesson); `lockBooking` was switched from FOR UPDATE for the same reason.

## ADR-015 Jobs, exports, backups and staff access (FEAT-004)
- **Queue**: `job_runs` is the durable queue. Unique `(kind, dedupe_key)` makes enqueue idempotent; workers claim with `FOR UPDATE SKIP LOCKED` and a 5 minute lease (an expired lease makes the job claimable again, which also covers a crashed worker); up to 5 attempts with exponential backoff (5 s doubling, cap 15 min), then `dead`. Handlers are the existing idempotent service methods, which take their own row locks and ledger keys, so a re-run after a lost lease has no second effect. Redis is not used by jobs (the DB lease alone prevents duplicate effects). The worker is an in-process interval (`JOBS_ENABLED`, `JOB_TICK_SECONDS`, default 30 s) that enqueues recurring jobs with `kind:time-bucket` dedupe keys, so any number of replicas or restarts enqueue each bucket once.
- **Cadence**: hold expiry and show-up sweep every 30 s, payment reconciliation every 5 min (skipped in production while the mock gateway is configured), reward expiry hourly, export cleanup hourly, job garbage collection daily.
- **Exports** run as jobs; files are written atomically to a private directory (`EXPORT_DIR`, mode 0600, keyed by venue and export UUID), checksummed, expire after `EXPORT_TTL_HOURS` and are deleted by a cleanup job. Download is an authorized JSON descriptor with base64 content (so the response stays inside the audited, permissioned API) and re-verifies the checksum. At most 100,000 rows; larger exports fail with `row_limit_exceeded` instead of truncating. Text cells that start with `= + - @ TAB CR` get a leading apostrophe; numbers are numeric cells; XLSX uses inline strings only. XLSX is produced by a small stored-ZIP writer (no dependency, no compression).
- **Reports** are live queries over venue-local business days, bounded to 366 days (62 for `cash`, which reuses `FinanceService.totals` once per day). Persisted daily revisions are not implemented (B-014).
- **Backups** are `scripts/backup.mjs` (pg_dump custom format of an exported repeatable-read snapshot, manifest with exact row counts taken in that same snapshot, SHA-256, `backup_runs` row, local retention) and `scripts/restore-rehearsal.mjs` (checksum, restore into a scratch database, exact per-table row counts and schema object counts compared with the manifest, scratch dropped). Running them on a schedule and uploading to encrypted storage is deployment work (B-005, B-014).
- **Staff access** only grants, changes and deactivates venue-scoped grants for existing accounts. It cannot create organization-wide grants, change organization-wide grants, or change the caller's own access. Grants are read on every request, so deactivation is effective immediately.
- **Test infrastructure**: the shared API rate limit is 100000/min in test harnesses (all test files share one Redis and one client IP; with 10 files the default 600/min produced intermittent 429s); the dedicated rate-limit specs set their own limits and now use a separate Redis database so parallel files cannot touch their counters.

## Open policy decisions (not decided in code)
These are named in the specification as pending. The planned defaults in final-business-policies.md are "proposed" and remain so until the owner approves them. Each owning feature must put the chosen value behind versioned configuration, not constants.

| Topic | Source | Planned handling |
|---|---|---|
| Billing rounding/increments for reserved duration | amendment, FR section 19 | Config field; quote stores the rule used. No default constant. |
| Show-up deadline `min(start+grace, end)`; grace initial 10 min | final-business-policies (proposed) | Config `showup.graceMinutes` (0 allowed); formula implemented but flagged "proposed" in code/docs until approved. |
| Pending-payment hold expiry `min(created+10min, start)`; active hold limit per actor | proposed | Config; limit unset until decided. |
| Cancellation deadline, fee basis for partially paid bookings, mandate eligibility | proposed | Fee basis is the CAPTURED amount (partial payments therefore charge the fee on what was captured). Deadline is the existing `freeUntilMinutesBefore` policy field. Mandate eligibility is not enforced (no autopay execution, B-013). Still awaiting owner approval. |
| Refund override authority | proposed: admin + MFA step-up + reason | Implemented through `refund:create` + step-up; no separate override role. |
| Loyalty window anchoring (first eligible credit) and earliest-expiry-first reservation | membership-rule-engine (proposed) | FEAT-003 implements the proposed defaults as FIXED behaviour (window anchored at the first eligible credit, non-overlapping; earliest expiry first), not as a configuration switch. They still await owner approval; changing them means changing `loyalty-engine.ts`. |
| Retention (30-day backups), delivery channel for daily reports | proposed | Backup retention is `BACKUP_RETENTION_DAYS` (default 30) and applies to local files and `backup_runs.retention_until`. No delivery channel for daily reports exists (B-014). |
| Reward coverage for add-ons, cross-resource redemption monetary rule | amendment | Config per program version. |

## Review round decisions

- Failed refunds (cancellation or `refund.failed` callback) open an attention case with kind `other` and dedupe key `refund_failed:<refundId>`. A new enum value would need a migration; the reason text and dedupe prefix identify the case. Cancellation still completes and reports refund state `failed`; the money is refundable again through `POST /payments/:id/refunds`.
- The mock gateway gets its published default secrets only when `NODE_ENV=test`. Elsewhere it uses the configured secrets or random per-process ones, so a reachable development or staging host cannot be sent forged webhooks. Production still refuses the mock.
- `POST /staff` treats accounts that hold an access grant in another organization as nonexistent (same 404). Accounts with no grants, or grants in the caller's organization, remain assignable, which keeps the onboarding flow (accounts are created by `bootstrap:admin` before any grant).
- Better Auth rate limiting uses a Redis fixed-window counter (`customStorage`) when `REDIS_URL` is set, with an in-process fallback if Redis is unreachable. Sessions stay in PostgreSQL (secondary storage was avoided because it would also move sessions).
- A webhook `payment.captured` whose provider payment id belongs to another order is recorded as `rejected_mismatch` with an attention case and answered 200, instead of rolling back the event row.

## Reconciliation with approved specifications (FEAT-002, round 2)

Authority order: `docs/backend/final-business-policies.md` (FBP), `admin-v1-amendment.md` (AMD), `state-machines.md` (SM), `membership-rule-engine.md` (MRE), `api-contracts.md` (API), `acceptance-tests.md` (ACC), then `functional-requirements-v1.md` (FR). The ten decisions in FBP are approved and are not reopened here. The "Proposed deterministic implementation defaults" block of FBP is a reviewed default set, not a closed decision; those items are tracked in the next sections.

Status values: **consistent** (matches spec), **superseded** (the spec settles something the entry still calls open or pending; the entry text is stale), **conflicting-fix-needed** (code or entry disagrees with the spec; location given), **not covered** (spec is silent; entry stays as an implementation choice).

| ID | Status | Spec reference | Note and code location |
|---|---|---|---|
| ADR-001 Drizzle | consistent | AMD "Platform" (prefer Drizzle) | |
| ADR-002 Vitest | consistent | engineering-standards.md | |
| ADR-003 Better Auth, no sign-up, reset inert | consistent for sign-in; not covered for reset | AMD "Platform"; FBP 10 | Password reset is not specified anywhere. See gaps file, item "password reset". |
| ADR-004 MFA and step-up | consistent | FBP 10 (mandatory MFA for production admins), ACC S01 | Step-up for refund/config/export/staff is stricter than the spec; FBP "Proposed" block asks for step-up on refund override only. Keep. |
| ADR-005 roles `org_admin`, `venue_admin`, `staff` | conflicting-fix-needed (owner confirmation) | AMD "Scope" (admin only, no staff role hierarchy) | `backend/src/modules/auth/rbac.ts:38` (`AdminRole`), `:46` (`ROLE_PERMISSIONS`). Three tiers read as a hierarchy. See unresolved U-12. Frontend D-006 (owner/manager/operator) is a different provisional set. |
| ADR-006 Planned routes answer 501 | consistent | API ("exact DTO schemas generated before parallel feature implementation") | |
| ADR-007 Embedded PG, built Redis | consistent | AMD "Engineering" (real PG/Redis) | |
| ADR-008 Data model | consistent | AMD "Booking, payments" (integer minor units, half-open intervals, append-only ledgers) | |
| ADR-009 Errors | consistent | API (error shape), error-catalog.md | |
| ADR-010 Runtime | consistent | | |
| ADR-011 PostgreSQL only allocation, idempotency, expectedVersion | consistent | AMD "Booking" (cache never authoritative), API | |
| ADR-011 default grace 15 min | conflicting-fix-needed | AMD "Booking, payments, sessions" (show-up grace configurable including zero; initial 10 minutes) | `backend/src/modules/config/policy-schemas.ts:12` (`graceMinutes ... .default(15)`). Change default to 10. The "Defaults chosen" bullet in ADR-011 and the "Open policy decisions" row "grace initial 10 min" disagree. |
| ADR-011 hold 10 min, `min(created+hold, start)` | consistent | AMD (hold 10 min, cannot extend beyond start), FBP proposed | `bookings.service.ts:202`. |
| ADR-011 lead time 10, slot 15, horizon 60 d, shift horizon 72 h | consistent as config defaults | AMD (lead 10 min). Others not specified | Slot, horizon and shift horizon are venue-configurable values with no spec number. Not covered. |
| ADR-011 shift max one, enforced as constant | conflicting-fix-needed | FR 3.1 ("maintained through controlled policy configuration rather than duplicated across application logic"), AMD ("one successful shift shared allowance") | Hard-coded in `db/schema/booking.ts:112` (CHECK 0..1), `modules/bookings/booking-changes.service.ts:175` and `:204` (`shiftCount: 1`), `modules/bookings/bookings.service.ts:43-44`. Move the limit to the `shift` policy as `maxSuccessfulShifts` (default 1). |
| ADR-011 arrival adjustment does not consume shift | consistent | FBP 4, SM ("adjustment no consumption"), ACC B06 | |
| ADR-011 duration = positive multiple of slot interval | conflicting-fix-needed | FR 3.1 (supported durations, min and max duration), FR 3.2 (pricing must cover every enabled duration), FR 7.2 | `modules/bookings/booking-context.service.ts:84`, `modules/bookings/availability.service.ts:42`. No allowed-durations list exists in `policy-schemas.ts` (`bookingRules`, lines 8-11). |
| ADR-011 early check-in rejected, walk-in at most 5 min in past | not covered | | Implementation choice. Keep. |
| ADR-011 no schedule means always open | not covered | AMD "Operations" requires configured hours | Keep, but the venue should be forced to publish a schedule before going live (gap file). |
| ADR-011 early completion keeps allocation | not covered | SM ("physical station occupancy and reservation availability shown separately") | Keep. |
| ADR-011 cash confirms immediately, UPI holds | consistent | AMD ("cash booking can confirm atomically") | |
| ADR-011 cancellation previews stored, fee on captured | consistent | FBP 2 and proposed block (percentage basis captured amount, cap, round half-up), API `cancel-preview` | Cancellation mode default `none` is allowed: the spec leaves exact fee unresolved (U-2). |
| ADR-011 config versions, `expectedVersion`, resolution | consistent | API (publish requires expected version and explicit resolution), FBP 8 | Scheduled `effectiveAt` exists in the schema; see gap file. |
| ADR-011 `/staff` deferred | superseded | | Staff routes were delivered in ADR-015. |
| ADR-012 rule AST, bounded | consistent | MRE | |
| ADR-012 access gate first, deny wins | consistent | FBP proposed block, MRE | |
| ADR-012 stacking by candidate set, stackable flag | consistent | FBP 1 (configurable per membership), FBP proposed block, ACC M03 | |
| ADR-012 `included` effects rejected | conflicting-fix-needed (scope) | AMD "Memberships and loyalty" (rules: included hours/sessions) | `backend/src/modules/benefits/rule-engine.ts:82-83`. Semantics of consumption are unresolved (U-5). |
| ADR-012 reward reserve at booking, consume at completion, forfeit at no-show | consistent | FBP 3 and 7, SM, ACC L01-L03 | |
| ADR-012 earning on reserved minus redeemed minutes at completion | consistent | FBP 5, AMD (unpaid overrun never earns), ACC B11 | |
| ADR-012 window anchored at first credit, earliest expiry first | consistent with the proposed block; not approved | FBP proposed block, MRE ("confirm anchor before release") | U-6. |
| ADR-012 reward value proportional across lines | not covered | FBP 6 (coverage configurable per game/accessory), AMD ("exact monetary coverage still needs an explicit rule") | U-7. |
| ADR-013 payment port, mock, test-key Razorpay | consistent | AMD, ACC P01-P05 | |
| ADR-013 gateway calls inside the DB transaction | conflicting-fix-needed | SM ("External provider calls outside DB transaction with durable intent and reconciliation") | `modules/payments/payments-core.service.ts:68` (`createRefund`), `modules/payments/payments.service.ts:88` (`createOrder`). Already recorded as BLOCKERS B-016. |
| ADR-013 refund override via `refund:create` plus step-up and reason | consistent with proposed default | FBP proposed block | U-11 keeps authority open. |
| ADR-013 daily closing revisions | consistent | AMD "Finance" (audited corrections), ACC O05 | |
| ADR-014 lock ordering | consistent | SM (serialized races) | |
| ADR-015 jobs queue and cadence | consistent | AMD "Operations", SM (jobs: queued, running, succeeded/retry/dead, lease recovery), ACC O07 for retry | |
| ADR-015 reports are live queries, no persisted daily revisions | conflicting-fix-needed | AMD (scheduled daily reports idempotent, retryable), ACC O07 | Reports service under `backend/src/modules/reports/` (`report_runs` table unused). See gap file. |
| ADR-015 backups by external scheduler, local retention, no S3 | conflicting-fix-needed (partly infrastructure) | AMD "Operations" (daily encrypted export to private S3, checksum, failure alert, restore rehearsal), ACC O08 | `backend/scripts/backup.mjs`. Retention 30 days is proposed only (U-10). |
| ADR-015 staff grants are venue scoped only | consistent | AMD (admin only) | Subject to U-12. |
| Open policy: billing rounding/increments | not settled by spec | AMD (reserved-duration billing), FR 19 | U-1. |
| Open policy: show-up deadline `min(start+grace,end)`, grace 10 | superseded | AMD (grace configurable, initial 10), FBP proposed block, ACC B05 | Approved as initial value; the "proposed" flag can be dropped. Code default needs fixing (see ADR-011 grace row). |
| Open policy: hold expiry, active hold limit | partly superseded | AMD (10 min hold, not beyond start; "exact boundary and active hold limits pending") | Expiry formula is approved. Limit remains open (U-4). |
| Open policy: cancellation deadline, fee basis, mandate eligibility | not settled by spec | FBP proposed block ("remain review items") | U-2, U-3. |
| Open policy: refund override authority | not settled by spec | FBP proposed block | U-11. |
| Open policy: loyalty anchoring and expiry order | not settled by spec | MRE | U-6. |
| Open policy: backup retention, report delivery | not settled by spec | AMD ("Retention and delivery channel pending") | U-10. |
| Open policy: reward coverage for add-ons, cross-resource monetary rule | partly superseded | FBP 6 (coverage configurable per game/accessory), AMD (cross-price redemption allowed) | Coverage toggle is approved; monetary rule is U-7. |
| Review: failed refund opens `other` attention case | consistent | AMD (attention kinds include payment mismatch and other exceptions) | |
| Review: mock secrets only in test | consistent | AMD, security | |
| Review: `POST /staff` cross-org treated as 404 | consistent | AMD (tenant isolation), ACC S02 | |
| Review: Better Auth rate limit on Redis | consistent | ACC S03 | |
| Review: mismatch webhook recorded as `rejected_mismatch` | consistent | ACC P02 | |

Frontend decisions that touch backend contracts (read only, from `bmz-frontend/DECISIONS.md` and `BLOCKERS.md`):

| Frontend ref | Status | Spec reference | Note |
|---|---|---|---|
| D-006 roles owner/manager/operator provisional | conflicting-fix-needed (frontend and U-12) | AMD (no staff hierarchy) | Backend permissions are authoritative; align after U-12. |
| D-010 stacking and grace not hardcoded | superseded | FBP 1, AMD (grace 10) | Both are now approved; mock values can use grace 10. |
| D-012/D-016 adapter hides player surcharge, shift allowance, allowed durations; one opening window per weekday; no `effectiveAt` | see `docs/backend/spec-gaps-for-round2.md` | FR 3.1, 7.1, AMD "Operations" | Backend fields are the gap, not the specs. |
| B-007 invoices, receipts, dues, customer spend | spec approves; backend gap | AMD "Finance", "Customers" | Gap file. |

## Unresolved money and entitlement decisions

Only items the specs do not settle. Each has a recommended default that the code may use behind versioned configuration until the owner approves. None is applied silently as confirmed policy.

- **U-1 Billing rounding and increments.** AMD fixes reserved-duration billing and integer minor units, but not rounding. Options: (a) price exactly the tariff line for the reserved duration and allow only configured durations (no rounding needed); (b) round up to a billing unit; (c) prorate between lines. Recommended: (a). Duration must be an allowed duration with a tariff line (FR 3.2, 7.2). Store the rule id on the quote.
- **U-2 Cancellation deadline and fee for partly paid bookings.** FBP fixes fixed-or-percent, cap at captured amount, half-up rounding. Open: deadline and the amount base when payment is partial. Options: deadline from `freeUntilMinutesBefore`; fee base = captured amount, or full booking price capped at captured. Recommended: keep `freeUntilMinutesBefore` and captured-amount base (as implemented), default mode `none` until the owner sets fee values.
- **U-3 Autopay mandate eligibility and failure handling.** AMD requires consent, revocation and a supported provider mandate. Open: which plans may auto-renew, retries, and what happens when the charge fails. Options: renewal fails and the plan expires at term end; or grace period of N days. Recommended: no grace, expire at term end, attention case, no retry charge without a fresh admin action.
- **U-4 Active hold limit per actor.** Options: none; 1 per customer; N per admin session. Recommended: no limit for admin-created holds (admin only v1, no customer checkout).
- **U-5 Membership `included` minutes/sessions.** AMD lists the rule type. Open: when usage is consumed and per what window. Options: reserve at booking and consume at completion (same as rewards, FBP 3); consume at booking. Recommended: reserve at booking, consume at completion, forfeit at no-show, release on cancellation, per membership term window, tracked separately from paid minutes (AMD: track paid, included and redeemed separately).
- **U-6 Loyalty anchor and reservation order.** MRE says "confirm anchor before release". Options: window anchored at first eligible credit (non overlapping) or calendar period; earliest expiry first or FIFO by grant. Recommended: as implemented (first credit, earliest expiry first).
- **U-7 Reward monetary coverage.** FBP 6 sets per game/accessory coverage; AMD says the exact monetary rule is still needed. Options: reward minutes cover the base line only; cover base plus covered add-ons; cover the full line value proportionally. Recommended: as implemented (proportional on every covered line after membership benefits), never reducing a line below zero and never bypassing access gates.
- **U-8 Invoice and receipt numbering, tax.** Specs list invoices, receipts and outstanding dues but give no numbering or tax rules. Options: tax-inclusive prices with no tax line in v1, or a per-venue tax rate on each line. Recommended: per-venue, per business year gapless sequence (`INV-yyyy-nnnnnn`, `RCP-...`), prices tax-inclusive, tax rate and registration number stored as venue fields and printed only if set. Corrections by credit note (invoice rows are append-only).
- **U-9 Outstanding dues definition.** Options: dues = invoiced total minus captured payments for completed or live sessions; or booking price minus captured payments for any non-cancelled booking. Recommended: first definition, and raise attention case `outstanding_dues` when a session completes unpaid.
- **U-10 Daily report delivery and backup retention.** AMD: pending. Recommended: in-app report revisions only (no email), retention 30 days (FBP/AMD proposal).
- **U-11 Refund override authority.** Recommended: venue admin and organization admin, step-up, reason, audited (as implemented).
- **U-12 Role model.** AMD says admin only and no staff role hierarchy, yet RBAC has `org_admin`, `venue_admin`, `staff`. Options: keep three tiers as access scopes; collapse to one admin role with venue scope. Recommended: keep scopes (org-wide vs venue) and do not add any new tier; owner to confirm whether `staff` stays. Do not expose payroll or hierarchy.
- **U-13 Password reset channel.** Specs are silent. Options: email via a provider; admin-initiated rotation only. Recommended: admin rotation through `bootstrap:admin` until the owner picks a provider (BLOCKERS B-003).
- **U-14 Per-hour player surcharge.** Specs approve per-player-count prices per duration (FR 7.1) but not a separate hourly surcharge. Recommended: model as tariff lines keyed by player count; no new surcharge concept.
