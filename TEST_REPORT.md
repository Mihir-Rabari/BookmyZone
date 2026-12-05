# Test report

Only results from commands that were actually run are recorded. Scope of this revision: **round 1 FEAT-001 to FEAT-005 plus round 2 FEAT-003 to FEAT-006**. Date of the final runs: 2026-12-03 (earlier sections below were measured on 2026-12-02). Environment: Node v22.23.4, npm 11.4.2, PostgreSQL 17.12 (embedded-postgres binaries, real server), Redis 7.2.5 (built from source), Linux x64, no container runtime (BLOCKERS B-001, B-002).

## Commands and results (run from `backend/`)

Round 2 final run, 2026-12-03, after FEAT-004, FEAT-005 and FEAT-006 were integrated in one tree (`PG_BIN_DIR=/projects/sandbox/.bmz-tools/pg17bin`). Round 1 numbers (79 unit, 134 integration, 32 concurrency) are superseded.

| Gate | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | pass |
| Lint | `npm run lint` | pass (0 errors) |
| Unit | `npm run test:unit` | 12 files, **148 passed**, 0 failed |
| Integration | `npm run test:integration` | 16 files, **200 passed**, 0 failed, about 78 s (real PostgreSQL, Redis, local SMTP capture, in-process S3 stub) |
| Concurrency | `npm run test:concurrency` | 4 files, **37 passed**. Run 3 times in a row before the review round 2 fixes (3/3 green); run once after them (green). |
| E2E | `npm run test:e2e` | 1 file, **19 Playwright tests passed** (about 4.4 s of test time); the contract test asserts exactly 137 operations (`toBe(137)`, no longer a lower bound) |
| Build | `npm run build` | pass |
| Compiled smoke | `npm run smoke:dist` | pass, 3 consecutive runs: `GET /health/ready` 200 `{"status":"ok","checks":{"postgres":"up","redis":"up"}}`, no unhandled error |
| OpenAPI | `npm run openapi:generate`, `npm run openapi:check` | regenerated, then up to date; OpenAPI 3.1.0, 137 operations, 0 planned |
| Migration drift | `npm run db:generate` | "No schema changes, nothing to migrate". Journal: 9 entries (0000 to 0008). integration/migrations.spec.ts applies all 9 to an empty database in order, re-runs as no-ops and serializes concurrent migrators. |
| Dependency audit | `npm audit --omit=dev` | 4 moderate advisories (esbuild dev server via better-auth/drizzle-kit, B-006), 0 high or critical |
| Infra lint | `npm run lint:infra` | pass |
| Docker build / compose / CI workflow | not re-run in round 2 | see FINAL_VERIFICATION.md for the round 1 podman evidence (B-001) |

Per-file counts, integration: auth 20, backup-restore 4, backup-storage 10, booking-engine 11, booking-lifecycle 14, catalog-and-config 13, invoices-dues 11, jobs-reports-staff 19, memberships-loyalty 20, migrations 10, password-reset 7, payment-intents 10, payments-finance 19, redis-and-limits 4, round2-benefits-autopay-reports 15, round2-lists-and-config 9. Unit: benefits 31, booking-rules 17, config 5, infra-and-export-format 6, invoice-math 6, mail-adapter 12, pricing 10, rbac 6, redact-and-errors 7, round2-contract 15, storage-adapters 28.

### Defects found and fixed in the round 2 integration run
- **`smoke:dist` crashed on shutdown with an unhandled `error` event** (`terminating connection due to administrator command`, SQLSTATE 57P01), seen in every run before the fix. Cause 1: `smoke-dist.mjs` sent SIGTERM and exited without waiting, so `with-services` stopped PostgreSQL under a server that was still shutting down. Cause 2: the `pg` pool had no `error` listener, so a connection dropped by the server (restart, failover) was re-emitted as an unhandled event and would crash the API in production too. Fix: `createPool` in `src/db/db.module.ts` now logs pool and checked-out client errors, and `smoke-dist.mjs` waits for the server to exit. No retry was added.
- **Autopay receipt (follow-up a)**: the successful autopay path already captures through `PaymentsService.settleOrder` and `capture`, which calls `InvoicesService.issueForPayment` in the same transaction as the payment insert (no gateway call in it). Only the failed-attempt row is inserted directly and needs no receipt. Test added: integration/round2-benefits-autopay-reports.spec.ts asserts exactly one receipt for the autopay payment.
- **Customer total spend vs dues (follow-up c)**: total spend subtracts refunds that are not failed (as soon as requested, same basis as the refundable amount); dues count processed refunds only. The approved spec only says "derive from captured payments minus refunds" (docs/backend/spec-gaps-for-round2.md), so neither is contradicted. Left as is and recorded as unresolved in DECISIONS.md (owner to confirm both).

### Acceptance tagging
New and changed tests carry acceptance IDs in their titles: M06, A-17 (autopay), O07, A-24 (daily reports), A-15, M03 (included benefits), A-31 (password reset), O08, A-27 (S3 backup), A-13, A-23 (invoices and dues). The mapping to evidence is in REQUIREMENTS_TRACEABILITY.md.

## Integration test inventory

`test/integration/migrations.spec.ts` (10 tests, real PostgreSQL)
- Migrations apply to an empty database; a second and third run are no-ops (schema fingerprint over columns, constraints, indexes and triggers is unchanged; journal row count is 6 (`0000` to `0005`)).
- Three concurrent migrators serialize on the advisory lock and leave 6 journal rows.
- All 62 tables (`CREATE TABLE` statements in `0001` and `0003`) exist and `btree_gist` is installed.
- `station_allocations`: overlapping active intervals rejected with SQLSTATE 23P01, adjacent intervals (before and after) allowed, overlap allowed once the earlier allocation is inactive.
- Invalid interval (end <= start), cross-venue composite FK (23503), non-positive capacity (23514), audit_events UPDATE/DELETE rejected (23000), one default membership plan per venue (23505).

`test/integration/auth.spec.ts` (20 tests, real PostgreSQL, Better Auth)
- Health endpoints public; unauthenticated admin routes return the `AUTH_REQUIRED` envelope with `x-correlation-id` equal to `correlationId`.
- Public sign-up is rejected and creates no user. Wrong password and unknown user give identical 401 messages; failed sign-ins are audited.
- Session cookie is HttpOnly, SameSite=Lax; `/me` lists grants.
- Tenant isolation: org admin sees both own venues; venue admin sees one and gets a 404 identical to a nonexistent venue for a sibling venue; another organization's admin gets 404 on read, audit and mutating routes; audit listing only returns the caller's organization; invalid venue id gives 404; bad pagination gives 400 `INVALID_INPUT` with `fieldErrors`.
- RBAC: staff gets 403 on audit and refund routes, 200 on `/payments` and on `/reports` (all 122 operations are implemented, no 501 route remains); deactivating an access grant takes effect on the next request; a user with no grant gets 403.
- Sessions: after sign-out a replayed cookie gets 401 `SESSION_EXPIRED`; an expired session gets the same.
- CSRF/origin: untrusted `Origin`, untrusted `Referer`, and cookie without origin all get 403; trusted origin passes the guard (then 404 from the payments handler for an unknown booking).
- Production mode (`NODE_ENV=production`, https origins, rate limiting on): admin without MFA is denied everywhere with `MFA_REQUIRED/enrollment_required`; enrollment requires a valid TOTP; MFA cannot be disabled (403); a new sign-in returns `twoFactorRedirect` with no usable session until a valid code is supplied; a sensitive route (refund) is allowed right after TOTP sign-in (the handler answers 404 for the unknown payment), then denied with `step_up_required` once evidence is older than the TTL, a wrong code does not restore access, a correct code does; the sign-in endpoint returns 429 after repeated failures.

`test/integration/redis-and-limits.spec.ts` (4 tests, real Redis and an unreachable Redis)
- Readiness reports Redis up with a real Redis. The API rate limit counts in Redis and returns the 429 `RATE_LIMITED` envelope. With Redis unreachable, readiness reports `degraded`, requests are still served, and the in-process limiter still returns 429. Readiness returns 503 when PostgreSQL is unavailable.

## Unit test inventory
- `config.spec.ts` (5): defaults, fail-fast without echoing secrets, production forces MFA, production hardening (https, Redis, auth rate limit, Razorpay keys), wildcard origins rejected.
- `rbac.spec.ts` (6): org/venue grant coverage, cross-org venue-id mismatch, staff limits, permission union, step-up permissions are admin permissions.
- `redact-and-errors.spec.ts` (6): redaction, error catalog status mapping against error-catalog.md, planned-route manifest integrity (unique ids, permissions, idempotency flags, step-up permissions).

## FEAT-002 measured concurrency results (real PostgreSQL 17; each row from `npm run test:concurrency`, 2026-12-02)

Requests are fired with `Promise.all` over real HTTP against one Nest process (pool of 20 connections). Elapsed time is wall clock for the whole batch.

| Scenario | Redis | Requests | Measured outcome | Elapsed |
|---|---|---|---|---|
| Same station, same slot (B01) | up | 20 | 1 x 201, 19 x 409 STATION_CONFLICT; 1 active allocation, 1 booking row | 178 ms |
| Same station, same slot (B01, B04) | down | 20 | 1 x 201, 19 x 409 STATION_CONFLICT | 146 ms |
| 20 distinct stations (B02) | up / down | 20 | 20 x 201 / 20 x 201 | 156 / 138 ms |
| 20 overlapping, shifted starts on one station | up / down | 20 | 4 x 201, 16 x 409 / 5 x 201, 15 x 409; zero overlapping active allocations (the winners depend on arrival order, the invariant does not) | 135 / 148 ms |
| 10 adjacent starts on one station | up / down | 10 | 10 x 201 / 10 x 201 | 104 / 107 ms |
| Accessory stock 5 over 20 stations, same slot (B03) | up / down | 20 | 5 x 201, 15 x 409 ACCESSORY_STOCK_EXHAUSTED / same | 180 / 176 ms |
| Same Idempotency-Key and body | up / down | 20 | 20 x 201, one booking id, one booking row | 98 / 80 ms |
| Concurrent shifts (different keys) | up / down | 10 | 1 x 200, 9 x 409 SHIFT_LIMIT; one booking_shifts row | 60 / 60 ms |
| Booking vs maintenance for the same window | up / down | 2 | 1 x 201, 1 x 409 STATION_CONFLICT | n/a |
| Check-in vs show-up sweep inside the grace window | up / down | 7 + sweep | 7 x 200, 1 session, state live | n/a |
| Check-in vs show-up sweep after the deadline | up / down | 7 + sweep | 0 sessions, state released_attention, 1 attention case, 0 active allocations; check-in callers got 409 VERSION_CONFLICT because the sweep committed first | n/a |

No scenario returned a 5xx (asserted in the test helper).

### Defect found by these tests and fixed
The first run of the 20-way accessory and overlapping-start scenarios timed out (30 s) with 500 responses. Cause: lock ordering. A booking inserted its row first (the foreign key to `accessories` takes `FOR KEY SHARE`) and then tried `SELECT ... FOR UPDATE` on the accessory row, which conflicts with other transactions' key-share locks, producing repeated deadlocks. Concurrent overlapping inserts into the exclusion-constrained table also deadlock each other. Fix (booking-context.service.ts): accessory rows and station rows are locked with `FOR NO KEY UPDATE` (self-conflicting, compatible with foreign key locks), always in the order accessory then station; the exclusion constraint stays the final arbiter. `TxService` additionally retries SQLSTATE 40001/40P01 (bounded). After the fix: 5 consecutive green runs, elapsed values above.

## FEAT-002 test inventory

`test/unit/pricing.spec.ts` (10): precedence, add-ons, player-count specific price, free resources, PRICE_MISSING, tariff monotonicity, negative/fractional/duplicate/wrong-mode lines.
`test/unit/booking-rules.spec.ts` (17): accessory peak-usage sweep (adjacency, mid-interval overlap, quantities), free-minutes computation, time zone conversion for Asia/Kolkata, overnight windows and closed exceptions, cancellation fee math, policy defaults and strict payloads, permitted actions, canonical JSON for idempotency hashing.
`test/unit/redact-and-errors.spec.ts`: manifest tests now run over the full manifest (`ALL_ROUTES`) and assert FEAT-002 routes are no longer served by the 501 placeholder.

`test/integration/catalog-and-config.spec.ts` (13, real PostgreSQL): CRUD, cursor pagination, phone/email normalization; `expectedVersion` 409 and mass-assignment rejection; duplicates and unknown references; role and tenant boundaries; game/accessory compatibility; tariff validation and versioning; historical quote preserved after a tariff change; PRICE_MISSING; policy versions drive decisions; archive blocked by future bookings and restore revalidation; rename keeps history and audit before/after; audit events written; schedule publish needs explicit resolution when bookings conflict, outside-hours rejection.
`test/integration/booking-engine.spec.ts` (11): create/overlap/adjacent, availability search (no allocation), maintenance both directions, accessory stock over the whole interval and under maintenance, quantity reduction guard, validation (players, duration, lead time, walk-in override, inactive), hold expiry `min(created+10 min, start)`, lazy expiry frees the slot, late capture never confirms, capture converts the hold once, hold release, Idempotency-Key replay/mismatch/required/rollback, quote expiry and total mismatch, tenant isolation.
`test/integration/booking-lifecycle.spec.ts` (14): one shift only (event logged, price/duration kept), partial-only/busy/earlier/stale/no-reason rejections, late-arrival adjustment (no shift consumption, no repricing, collision rolls back), check-in window and idempotency, session completion without overtime and overrun attention, show-up expiry and audited recovery, recovery conflict, zero grace and sweep idempotency, cancellation preview/cancel/stale preview, no-show deadline and forfeiture response, attention resolution (wait, no-show, shift of a released booking with a changed tariff), shift search leaves the booking untouched, shift overlapping its own interval, accessory shortage at the shift target.

`test/concurrency/booking-concurrency.spec.ts` (16): see the measured table.



## FEAT-003 measured concurrency results (real PostgreSQL 17; `npm run test:concurrency`, 2026-12-02)

Same method as above (`Promise.all` over real HTTP, one Nest process, pool of 20). Elapsed values are from the last of the repeat runs.

| Scenario | Redis | Requests | Measured outcome | Elapsed |
|---|---|---|---|---|
| Same webhook event delivered 20 times | up | 20 | 1 x 200 processed, 19 x 200 duplicate; paymentRows=1; webhookEventRows=1; captureAuditRows=1 | 156 ms |
| Same webhook event delivered 20 times | down | 20 | 1 x 200 processed, 19 x 200 duplicate; paymentRows=1; webhookEventRows=1; captureAuditRows=1 | 60 ms |
| One payment, 20 webhook event ids + 1 verify call | up | 21 | 1 x 200, 20 x 200 processed; paymentRows=1; attentionCases=0 | 125 ms |
| One payment, 20 webhook event ids + 1 verify call | down | 21 | 1 x 200, 20 x 200 processed; paymentRows=1; attentionCases=0 | 147 ms |
| Redeem 30 min x 20 bookings from a 60 min balance | up | 20 | 2 x 201, 18 x 409 REWARD_BALANCE_CONFLICT; reservedMinutes=60; bookingRows=2; balance=0 | 187 ms |
| Redeem 30 min x 20 bookings from a 60 min balance | down | 20 | 2 x 201, 18 x 409 REWARD_BALANCE_CONFLICT; reservedMinutes=60; bookingRows=2; balance=0 | 163 ms |
| Redeem the last 30 min x 20, then release | up | 20 | 1 x 201, 19 x 409 REWARD_BALANCE_CONFLICT; balanceAfterCancel=30; stillReserved=0 | 204 ms |
| Redeem the last 30 min x 20, then release | down | 20 | 1 x 201, 19 x 409 REWARD_BALANCE_CONFLICT; balanceAfterCancel=30; stillReserved=0 | 220 ms |
| Complete one session x 20 (different keys) | up | 20 | 20 x 200; grants=1; earnedMinutes=30; progressRows=1; progressPaidMinutes=60; creditMarkers=1 | 244 ms |
| Complete one session x 20 (different keys) | down | 20 | 20 x 200; grants=1; earnedMinutes=30; progressRows=1; progressPaidMinutes=60; creditMarkers=1 | 229 ms |
| Refund 1000 x 20 against a 15000 payment (service level) | up | 20 | 15 x ok, 5 x REFUND_LIMIT; refundedMinor=15000; refundRows=15 | 66 ms |
| Refund 1000 x 20 against a 15000 payment (service level) | down | 20 | 15 x ok, 5 x REFUND_LIMIT; refundedMinor=15000; refundRows=15 | 62 ms |
| Cancellation refund vs 19 admin refunds of 15000 | up | 20 | 1 x 200, 1 x 201, 18 x 409 VERSION_CONFLICT; refundedMinor=15000; refundRows=1 | 88 ms |
| Cancellation refund vs 19 admin refunds of 15000 | down | 20 | 1 x 200, 1 x 201, 18 x 409 VERSION_CONFLICT; refundedMinor=15000; refundRows=1 | 119 ms |
| Daily close x 20 and membership sale x 20 (one customer, one plan) | up | 20 + 20 | closes: 1 x 201, 19 x 409 VERSION_CONFLICT; sales: 1 x 201, 19 x 422 INVALID_TRANSITION; membershipRows=1, paymentRows=1 | n/a |
| Daily close x 20 and membership sale x 20 (one customer, one plan) | down | 20 + 20 | closes: 1 x 201, 19 x 409 VERSION_CONFLICT; sales: 1 x 201, 19 x 422 INVALID_TRANSITION; membershipRows=1, paymentRows=1 | n/a |

Interpretation: duplicate webhook delivery produces one payment row, one webhook_events row and one `payment.captured` audit event; concurrent redemption never reserves more than the 60 minutes granted, the 18 losers leave no booking, reservation or payment rows; completion races earn once; refunds never exceed the capture. In the cancel-vs-admin-refund race both a cancellation (200) and one admin refund (201) returned success but only one 15000 refund row exists; the test asserts that money moved exactly once (admin wins x 15000 + the cancellation's reported `refundedMinor` = 15000). Which side moves the money depends on arrival order, the invariant does not.

## FEAT-003 test inventory

`test/unit/benefits.spec.ts` (28): predicate AST validation (unknown operators/fields/keys, depth and node limits, rule effects, `included` rejected); predicate evaluation (compound PS5 + single player + GTA6, whole-interval time windows, weekday and overnight windows in Asia/Kolkata); access gate (exclusive resources, allowed plan set, explicit deny wins, partial coverage including a shifted interval); benefit math (fixed before percent, half-up once per line, caps, lowest special tariff, line-scoped predicates, trace); stacking (stackable-only combinations, best non-stackable wins, tie by priority then id, order independence, no benefit); reward reservation (earliest expiry first, validity through interval end, expiry boundary), proportional reward split, coverage per game/accessory, paid-minute earning, non-overlapping progress windows (repeatable and once per window, window-end boundary); cancellation fee math; mock and Razorpay-adapter signature checks; live Razorpay keys refused; mock gateway refused in production.

`test/integration/memberships-loyalty.spec.ts` (20, real PostgreSQL): rule validation errors; default plan assignment (transactional, lazy for older customers, single default); immutable plan versions (old quote and old membership keep their version, stale version cannot be sold); preview; access gate (restricted resource, rewards do not bypass, compound exclusive rule, explicit deny, whole-interval coverage for quote, shift and adjust-arrival); stacking over HTTP; idempotent and duplicate-safe sales; renewal, consent and cancel-renewal; earning after completion (once, idempotent, append-only ledger, DB overspend trigger); reserve/refuse/release with the paid/reward split in the quote; consume-on-completion; no-show forfeiture; expiry boundaries and no revival; hold expiry release; per-game coverage; independent programs; idempotent adjustments with audit.

`test/integration/payments-finance.spec.ts` (16, real PostgreSQL, mock gateway): orders from the authoritative quote and reuse, cross-venue 404; signature/ownership/amount verification, replay and duplicate verify; under/over/failed gateway payments rejected; webhook signature, tamper and event-id checks, single effect with duplicate and re-sent events, mismatch rejection with attention cases, unknown order, late capture after hold expiry, refund callbacks; reconciliation (once, and mismatch reporting); refund caps, permission, reason, version, idempotency; gateway failure rollback and retry; cancellation refund through the gateway with fee snapshot; paid membership activated by capture; expenses (validation, concurrency, roles); daily closing (expected cash vs independent SQL, append-only revisions, reasons, future/invalid dates, roles).

`test/concurrency/benefits-concurrency.spec.ts` (16): see the table above.

Existing FEAT-001/FEAT-002 integration tests were adjusted, not weakened: `auth.spec.ts` used `/payments` and `/payments/orders` as 501 examples and now asserts the real behavior (200 for `/payments`, 501 from a still-planned FEAT-004 route `/reports`, 404 from the handler for an unknown booking/payment on the guard and step-up probes, which proves authorization passed); `booking-lifecycle.spec.ts` now expects the cash payment to be captured (15000), the 10% fee (1500) and a 13500 refund to be executed, and adds a no-show assertion that the payment stays captured with no refund; `migrations.spec.ts` journal count moved from 4 to 6 (migrations 0004 and 0005).

## FEAT-004 results (real PostgreSQL 17.12 and Redis 7.2.5, 2026-12-02)

Gates after the final source change: typecheck pass, lint pass, unit 79/79, integration 134/134, concurrency 32/32, `npm run build` pass, `npm run smoke:dist` pass, `npm run openapi:check` up to date, `npm audit --omit=dev --audit-level=high` exit clean (4 moderate, B-006).

### Backup and restore rehearsal (`test/integration/backup-restore.spec.ts`, 4 tests, pg_dump/pg_restore 17.5 built from source, B-015)
Measured in the sandbox on the test database (tiny: 63 tables, 66 rows, 171 indexes, 18 triggers, 252 constraints; extensions btree_gist and plpgsql). These numbers show the mechanism works. They are not RPO/RTO evidence for production data volumes.

| Check | Result |
|---|---|
| Backup of a consistent exported snapshot (dump + manifest + `backup_runs` row) | succeeded; dump about 0.25 MB uncompressed (tools built without zlib); backup 182 ms in the replay below |
| Checksum SHA-256 of dump equals manifest | equal |
| Restore into scratch database | 309 ms |
| Row counts per table, backup manifest vs restored | 63 of 63 tables equal, 0 mismatched; the live source had 1 extra customer added after the backup, and the restore matched the backup, not the live data |
| Index, trigger, constraint and extension counts | equal (171 / 18 / 252 / btree_gist, plpgsql) |
| Corrupted dump (one flipped byte) | rejected by checksum, exit code 1, scratch database not left behind |
| Failed backup (tool missing) | `backup_runs.status = failed`; `GET /backups/status` shows `failed: true` without the error text or object key, and still reports the earlier success |

### Job double-run evidence (`test/integration/jobs-reports-staff.spec.ts`)
| Scenario | Result |
|---|---|
| Same (kind, dedupeKey) enqueued twice | 1 row |
| 3 workers race for one job | handler ran 1 time; job `succeeded` and never claimed again |
| Lease still live / lease expired | live lease not stolen; expired lease re-run once (attempts 2) |
| Always-failing handler | attempts 1..4 `retry` with a future `run_at`, attempt 5 `dead`; `last_error` stored, status endpoint shows counts only (payload and error text absent) |
| Scheduler ticks twice in one time bucket | second tick enqueues 0 |
| Hold expiry via queue, two drains in parallel, then a later run | booking `expired` once, version unchanged by the later run, station bookable again |
| Show-up sweep via queue, two drains in parallel | booking becomes `no_show` or `released_attention` |
| Reward expiry handler twice concurrently on one 90 minute lapsed grant | 90 minutes expired in total, 1 `expire` ledger row, balance 0; third run expires 0 |
| Payment reconciliation job on the mock gateway | job `succeeded` |

### Infra and CI verification (what was and was not executed)
- `.github/workflows/ci.yml`, `docker-compose.dev.yml` and `backend/Dockerfile` were NOT executed (no CI runner, `docker` is podman without conmon, B-001). The workflow now has a `verify` job and a `docker-smoke` job (docker build, migrate and boot the image, probe `/health/ready`, assert non-root and pg_dump 17); the `docker-smoke` job and every docker command are unexecuted.
- Lint: `npm run lint:infra` passes; the unit test "the lint rejects broken workflows" shows it fails on a missing `runs-on`, an unknown `npm run` script, an unknown `needs`, an unpinned action, bad YAML, a missing build context, and a Dockerfile without USER/CMD or with a missing COPY source.
- Replay of the Dockerfile on the host in a clean directory: `npm ci`, `npm run build`, `npm prune --omit=dev` (205 MB production `node_modules`), then with only that tree plus `drizzle/` and `scripts/`: `node scripts/migrate-dist.cjs` migrated, `node dist/main.js` booted with the scheduler enabled and `/health/ready` returned `200 {"status":"ok","checks":{"postgres":"up","redis":"up"}}`, `scripts/backup.mjs` and `scripts/restore-rehearsal.mjs` succeeded from that tree (63 tables, 13 rows, 0 mismatches). That tree was deleted afterwards. This replays the Dockerfile's steps; it does not prove the Alpine image builds (for example the `apk add postgresql17-client` line).
- CI steps that need the runner (apt install of redis-server and `postgresql-client-17`, `upload-artifact`) were not run.

### Defect found while verifying
Adding 23 more integration tests pushed the shared per-IP API rate limit (600/min, one Redis for all test files) over its limit and produced intermittent `429 RATE_LIMITED` in unrelated specs (first full run: 8 failed tests in `catalog-and-config.spec.ts` and a failing suite entry for the new spec; second full run: 2 failed tests in `booking-lifecycle.spec.ts`, error body `RATE_LIMITED`). Fix in the test harness only: `API_RATE_LIMIT_PER_MINUTE=100000` by default, and the rate-limit specs now use their own limits and a separate Redis database (`/1`). No production code or assertion was weakened. Two consecutive full runs afterwards: 131/131.

## FEAT-004 test inventory
`test/integration/jobs-reports-staff.spec.ts` (19): queue semantics (5), scheduled maintenance of bookings/rewards/payments (4), reports and calendar (3), exports (5: permission, idempotency, formula safety with `unzip -t` OOXML validation, all 9 types, tenant scope and expiry), staff access (2).
`test/integration/backup-restore.spec.ts` (4), described above. `test/unit/infra-and-export-format.spec.ts` (6): infra lint accepts the committed files and rejects broken ones, formula prefixing, CSV quoting, XLSX framing without formula cells, backoff.
`test/integration/auth.spec.ts` was changed (not weakened): the RBAC test used `/reports` as its 501 example; it now asserts staff gets 200 for `report:read` and 403 for `/staff`.

## FEAT-005 results (2026-12-02, same environment; PG_BIN_DIR=/projects/sandbox/.bmz-tools/pg17bin, REQUIRE_PG_TOOLS=1)

Final full run on the committed source, from `backend/`:

| Gate | Command | Result | Time |
|---|---|---|---|
| Typecheck | `npm run typecheck` | pass | 9 s |
| Lint | `npm run lint` | pass | 3 s |
| Build | `npm run build` | pass | 10 s |
| Unit | `npm run test:unit` | 7 files, 79/79 | 1.3 s |
| Integration | `npm run test:integration` | 10 files, 134/134 (includes the 4 backup/restore tests with real pg_dump/pg_restore) | 38 s |
| Concurrency | `npm run test:concurrency` | 2 files, 32/32 | 16.2 s |
| E2E | `npm run test:e2e` | 19/19 | 4.3 s test time |
| Compiled smoke | `npm run smoke:dist` | pass (`/health/ready` 200, postgres up, redis up) | 4 s |
| OpenAPI drift | `npm run openapi:check` | pass | 2 s |
| Infra lint | `npm run lint:infra` | pass | <1 s |
| Dependency audit | `npm audit --omit=dev` | 4 moderate (esbuild dev-server advisory via better-auth/drizzle-kit, B-006), 0 high/critical | |

### E2E suite (`test/e2e/admin-journey.spec.ts`, `scripts/run-e2e.mjs`, `playwright.config.ts`)
- This repository has no admin frontend, so no browser page is driven. The suite uses Playwright's `APIRequestContext` (`@playwright/test` 1.65.2). Chromium is installed in the sandbox cache but unused. A browser UI e2e remains for the frontend workstream.
- `npm run test:e2e` flow: `nest build`; `with-services.mjs` starts real PostgreSQL 17 and Redis 7.2.5; `run-e2e.mjs` migrates and seeds (org, two venues, org admin, venue staff, one extra account) through the compiled bootstrap service, boots **`dist/main.js` as a separate process** with `REQUIRE_ADMIN_MFA=true`, mock gateway with known test secrets, the job scheduler on (`JOB_TICK_SECONDS=1`), then runs Playwright. The test process never imports application code except the TOTP helper.
- Journey (serial, 19 tests): unauthenticated 401 with correlation id; enumeration-identical sign-in failures; public sign-up refused; MFA enrollment, second-factor sign-in, MFA cannot be disabled; untrusted-origin mutation 403; staff sign-in with MFA; catalog and pricing setup; cash booking, idempotent replay, overlapping reservation 409; one shift then SHIFT_LIMIT; cancel preview, cancel, idempotent replay; gateway booking pending, bad webhook signature 403, signed webhook confirms, duplicate event id and repeated payment leave one payment row; walk-in booking, check-in at start time, live floor, session completion; refund (staff 403, missing reason 400, over-amount rejected, partial refund 201); expense, closing preview, closing revision, stale revision 409; five report types; CSV export through the real job scheduler with SHA-256 equal to the stored checksum and a formula-injection cell not emitted raw; calendar range and 366-day bound; staff grant, role change, stale-version 409, deactivate; staff 403 on audit, sibling and unknown venue both 404; SQL/script payloads stored as data, mass-assignment 400, negative limit 400; 20-way booking race; contract probe.
- Measured in the e2e run (from `reports/e2e-junit.xml`): 20 simultaneous bookings for one station and interval over HTTP to the compiled build gave **1 x 201, 19 x 409 STATION_CONFLICT in 184 ms**, and payment rows went from 3 to 4 (exactly one new payment). The webhook test recorded one payment row after three deliveries. The contract probe sent an unauthenticated request to **all 122 operations** in `contracts/openapi.json` and found **0 unrouted**; no path lies outside `/api/v1/admin`, `/api/v1/webhooks` and health. The probe was checked against a real miss (`GET .../nope` returns 404 `Cannot GET ...`).
- Limits of the contract probe: it proves routing, not response schemas. Schema conformance of responses is not validated against the OpenAPI document.
- Defects found while writing the suite were all test mistakes (quotes do not check conflicts, the booking does; check-in opens at the scheduled start; a signed webhook confirms the booking on its own because the signature authenticates the payload; PATCH requires `expectedVersion`; the audit route is `/audit`). No product code changed and no assertion was relaxed to make a test pass.

### Acceptance mapping
Acceptance IDs are tagged in e2e test titles and cited by name in REQUIREMENTS_TRACEABILITY.md. FEAT-005 moved SH-10, AU-02, B01 and S03 from Partial to Verified. The remaining Partial rows keep their stated gaps.

### Not run
- Docker build, compose stack, CI workflow (B-001; the workflow now includes `npm run test:e2e` but has never executed).
- Load/performance targets, SAST, container and secret scans, coverage thresholds, Razorpay sandbox, AWS infrastructure.

## Not covered (see REQUIREMENTS_TRACEABILITY.md)
- Not implemented: `included` membership effects (B-010), invoices/receipts/dues (B-012), autopay/auto-renew execution (B-013), notifications, persisted daily report revisions, scheduled backups, S3/KMS (B-014, B-005), e2e suite (FEAT-005), Docker/CI run (B-001).
- Never exercised: the Razorpay HTTP adapter against Razorpay (B-011); production-mode gateway refusal end to end (unit-tested only: `assertGatewayUsable`); step-up on the refund route is covered by `auth.spec.ts` with a not-found payment, not with a real refund under production MFA.
- Not measured: the exact-instant race between hold expiry and a payment capture (P01 stays Partial); accessory coverage and cross-station reward pricing over HTTP (L04, L05 Partial).
- Redis is intentionally not used on the booking, reward or payment paths; every concurrency scenario was run with Redis up and unreachable.


## Review fixes (post-review round)

Gates after the fixes: typecheck pass, lint pass, unit 79/79, integration 133/133 (was 131; +2 failed-refund tests; later 134/134, see the second review fixes), concurrency 32/32, e2e 19/19, `openapi:check` up to date. Existing assertions were not weakened.

- `payments-finance.spec.ts`: a gateway refund reported as `failed` during cancellation is returned as `failed`, opens an attention case and can be retried; a `refund.failed` callback opens exactly one attention case (two deliveries).
- `jobs-reports-staff.spec.ts`: an email belonging to another organization gets the same 404 code and message as an unknown email.
- `auth.spec.ts`: the step-up test now also probes `config:write` (publish policy), `export:create` and `staff:manage` (grant staff) over HTTP: 401 `step_up_required` after the evidence expires, not 401 after a fresh TOTP. The production-mode sign-in limit test (5 per minute, 429) now runs against the Redis-backed limiter.

## Second review fixes

- `refundedMinor` in the cancellation response now excludes `failed` refund rows (matching `PaymentsCoreService.refundedMinor`); the failed-refund cancellation test asserts it is `'0'`.
- New integration test: a webhook that replays a provider payment id owned by another order returns 200 `rejected_mismatch`, opens exactly one `payment_mismatch` case (also on a second delivery), and creates no payment.
- The refund-failed case text now says to retry from the payment and to resolve the case from the attention list once a retry succeeds (the existing resolve endpoint is the closure path; no automatic closure was added).
- Gates: typecheck pass, lint pass, unit 79/79, integration 134/134 (38 s, one run), concurrency 32/32, e2e 19/19, `openapi:check` up to date, build pass.

## Round 2 review fixes, pass 2 (review 2026-12-03-094329)

Gates: typecheck pass, lint pass, build pass, unit 148/148, integration 203/203 (+3 tests), concurrency 37/37 (one run), `openapi:check` up to date. E2e: 19/19 in 8 of 9 runs. The first run after the change failed `[S03][AU-02] unauthenticated and cross-origin requests are rejected` once; the failure detail was not kept, the next 7 runs with the change and 4 runs on the base commit were all green. That test touches sign-in and anonymous requests, not the changed reset, report or capture code; the cause is not identified.

New tests:
- `password-reset.spec.ts`: reset request audit rows, one per venue for a known org admin and one unscoped for an unknown address, actor null, visible in the venue audit list.
- `password-reset.spec.ts`: a failing SMTP send logs a warning per recipient and the report run is stored.
- `payments-finance.spec.ts`: verify locks the booking before the order (another transaction holding the booking can still update the order row).

## Intermittent e2e failure: [S03][AU-02]
The test failed once in about 9 e2e runs earlier and the output was not kept. 15 isolated runs and 16 full e2e runs afterwards all passed, so the cause is unknown and no product change was made. The AU-02 assertions now put the response status, body and headers in the failure message (`test/e2e/admin-journey.spec.ts`). If it fails again, the message identifies which request deviated. No retries are used.

## Round 3 FEAT-001
Baseline and new tests are listed in FINAL_VERIFICATION.md "Round 3 baseline". New: invoice settings vs issuing (2 tests), refund webhook lock order (2 tests), per-recipient report mail failure (1 test). The `[S03][AU-02]` section above is superseded by IMPLEMENTATION_PROGRESS.md "Round 3, FEAT-001" (probable cause: stale e2e server port, runner now waits for exit and refuses a busy port).


## Round 3 FEAT-004
- New `integration/response-contract.spec.ts` (9 tests): builds the OpenAPI document from the running app, sends real requests (expenses, plans with named rules and `renewable`, loyalty programs, catalog resources, quote, booking, cancel preview, cancel, calendar, holds, payments, invoices, dues, sessions, memberships, report runs) and validates each 2xx body with Ajv against the declared schema. It includes a negative check (an undeclared field is rejected) and a coverage floor of 40 operations. Before the schema fixes it failed on plan, program, expense, customer, quote, cancel preview, calendar and booking responses.
- Plan behaviour tests in the same file: rule names stored and returned, unchanged names and flag create no version, a renamed rule or flipped flag creates version 2 or 3, empty name rejected, non-renewable plan refuses renewal and autopay consent (422).
- Gates: unit 155/155, integration 227/227, concurrency 41/41, e2e 20/20, `openapi:check` current. `ajv` and `ajv-formats` were added as dev dependencies (already in the lockfile as transitive packages).

## Go-live pass (2026-12-05)

Environment: authoring sandbox, Node 22.23, embedded PostgreSQL 17 and Redis 7.2.5 through `scripts/with-services.mjs`, `PG_BIN_DIR=/projects/sandbox/.bmz-tools/pg17bin`, `REQUIRE_PG_TOOLS=1`. Commands run from the commit that follows `5b2ca25` plus the documentation commit; no source code changed in this pass.

| Gate | Result |
|---|---|
| Backend lint, typecheck, build | pass |
| Backend unit | 156 passed |
| Backend integration | 236 passed, 0 skipped (with `PG_BIN_DIR` and `REQUIRE_PG_TOOLS=1`, so backup tests ran) |
| Backend concurrency | 43 passed |
| Backend `smoke:dist` | pass (`/health/ready` 200, postgres and redis up) |
| Backend e2e (API-level Playwright) | 20 passed, run twice back to back, both green |
| Backend `openapi:check` | up to date |
| Frontend lint (with `check-no-hex`), typecheck, build | pass |
| Frontend vitest | 391 passed (56 files) |
| Frontend Playwright mock project (`chromium`, `build:e2e`) | 90 passed |
| Not run | Frontend `fullstack` Playwright project (needs the full local stack; last evidence in `frontend/docs/fullstack-evidence.md`), Docker image builds (no usable daemon), GitHub CI, anything against Razorpay, SMTP, S3, KMS or AWS |

Notes:
- Integration went from 221 passed and 15 skipped (earlier runs without the pg tools) to 236 passed and 0 skipped because `REQUIRE_PG_TOOLS=1` and `PG_BIN_DIR` were set.
- The runtime port fix works: `test:e2e` and `smoke:dist` chose free ports and passed, and `test:e2e` passed twice in a row (20 of 20 each). Two runs do not prove the earlier flake is gone; they show no collision in this pass.
- Failures: none.

## Fast ops final run (task fast-ops-upi FEAT-005, 2026-12-05)
Environment: worktree `bmz-ops`, `PG_BIN_DIR=/projects/sandbox/.bmz-tools/pg17bin`, embedded Postgres, host Redis. All commands were executed; counts are from the logs.

| Suite | Result |
|---|---|
| Backend typecheck, lint, build | pass |
| Backend `test:unit` | 156 passed (13 files) |
| Backend `test:integration` | 244 passed (20 files) |
| Backend `openapi:check` | up to date |
| Frontend typecheck, lint (with `check-no-hex`) | pass |
| Frontend vitest | 405 passed (58 files) |
| Frontend `build` | pass |
| Frontend Playwright `chromium` (mock API) | 95 passed |
| Frontend Playwright `fullstack` (real backend, `BMZ_BACKEND_DIR=bmz-ops/backend`) | 72 passed (11.1 min) |
| Not run | `test:concurrency`, backend `test:e2e` and `smoke:dist` in this pass, Docker builds, CI, real UPI, Razorpay, SMTP, S3, KMS |

Failures: none. Regenerated fullstack screenshots and `fullstack-evidence.md` were reverted, not committed.

## Review 2026-12-05-000001 follow-up (task fast-ops-upi)
Environment: worktree `bmz-ops`, `PG_BIN_DIR=/projects/sandbox/.bmz-tools/pg17bin`, embedded Postgres, host Redis. Changes are backend only (see D-035), so frontend suites were not re-run and their results from the final run above stand.

| Suite | Result |
|---|---|
| Backend typecheck, lint, build | pass |
| Backend `test:unit` | 156 passed (13 files) |
| Backend `test:integration` | 247 passed (20 files); 3 new in `upi-manual-payments.spec.ts` (walk-in hold floor, unrelated case kept open on confirm, UPI membership refused) |
| Backend `test:concurrency` | 44 passed (7 files); new UTR race test, 5 rounds, each 1x 200 and 1x 409 `DUPLICATE_UTR`, one payment row |
| Backend `openapi:check` | up to date (no contract change) |
| Not re-run | frontend vitest, Playwright `chromium` and `fullstack` (no frontend or contract change; no fullstack spec sells a UPI membership) |

Not fixed, with reasons in D-035: payment after hold expiry (needs an owner decision), UTR format (kept loose on purpose).

## Membership dialog UPI follow-up (task fast-ops-upi)
`AddMembershipDialog` hides UPI and shows a hint (see D-035). Frontend only.

| Suite | Result |
|---|---|
| Frontend typecheck, lint | pass |
| Frontend vitest | 408 passed; 3 new in `membership-methods.test.ts` |
| Playwright `chromium` `customers-memberships.spec.ts` | 12 passed; "adds a membership from the profile" now checks the hint and that UPI is not an option |
| Not re-run | Playwright `fullstack` (its membership flow uses the default cash method, unchanged), full chromium suite |

## Simulator pricing round results (task sim-pricing-round)
Environment: worktree `bmz-ops`, `PG_BIN_DIR=/projects/sandbox/.bmz-tools/pg17bin`, embedded Postgres, host Redis. All numbers are measured in this round.

| Suite | Result |
|---|---|
| Backend typecheck, lint | pass |
| Backend `test:unit` | 199 / 199 |
| Backend `test:integration` | 308 / 308 |
| Backend `test:concurrency` | 48 / 48 (includes bundle vs station race and cross-table UTR race) |
| Backend `test:e2e` | 20 / 20 |
| Frontend lint, typecheck | pass |
| Frontend vitest | 439 / 439 |
| Frontend build | pass |
| OpenAPI | regenerated, 148 operations, `frontend/contracts/openapi.json` byte-identical to the backend copy |
| Playwright (`chromium`, `fullstack`) | not run; the owner does browser testing |

Notes:
* The e2e Razorpay path runs with `RAZORPAY_ENABLED=true` set in `scripts/run-e2e.mjs`. The default-disabled behaviour (422 `PAYMENT_METHOD_DISABLED`) is covered by `test/unit/config.spec.ts` and the integration `upi-manual-payments.spec.ts`.
* Before the OpenAPI regeneration one unit test (`round2-contract.spec.ts`, every manifest route is published) and one e2e test (operation count) failed; both pass after regeneration.
* New specs: `sim-bundles-pricing`, `sim-loyalty-pools`, `upi-late-confirm`, `membership-upi-confirm`, `membership-expiry-reminders` (integration), `sim-bundle-concurrency`, `membership-utr-race` (concurrency), `sim-edge-cases` (unit).
* Existing tests that expected a 90-minute booking to fail without a 90-minute line were updated (`pricing.spec.ts`, `round3-policies.spec.ts`).
* Not exercised: real UPI payment, Docker build, CI, Razorpay, SMTP, S3, KMS.

Review fixes round (pricing): integration 320/320 (+12: review-fixes-pricing-round, migration-0016-order), unit 199, concurrency 48, e2e 20 (operation count 149), frontend typecheck pass.
