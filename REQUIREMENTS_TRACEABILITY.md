# Requirements traceability

Status vocabulary: **Verified** = implemented and covered by a passing automated test whose name is cited; **Partial** = only the cited part is implemented/tested; **Planned** = assigned to a later feature, nothing claimed; **Deferred** = outside the backend workstream; **Blocked** = cannot be done without an external dependency.

Evidence paths are relative to `backend/`. Status is updated only when a test has actually run and passed (see TEST_REPORT.md). Authority order: final-business-policies.md, admin-v1-amendment.md, engineering-standards.md, then the original specification.

## 1. Original functional specification (functional-requirements-v1.md section 18)

| ID | Scenario | Expected | Feature | Status | Evidence / note |
|---|---|---|---|---|---|
| BK-01 | Valid station reservation | Booking confirmed | FEAT-002 | Planned |  |
| BK-02 | Overlapping station reservation | Rejected | FEAT-002 | Planned |  |
| BK-03 | Adjacent non-overlapping reservations | Allowed | FEAT-002 | Planned |  |
| BK-04 | Player count exceeds capacity | Rejected | FEAT-002 | Planned |  |
| BK-05 | Inactive station selected | Rejected | FEAT-002 | Planned |  |
| BK-06 | Invalid booking duration | Rejected | FEAT-002 | Planned |  |
| BK-07 | Missing required price | Rejected | FEAT-002 | Planned |  |
| AC-01 | Compatible accessory available | Allowed | FEAT-002 | Planned |  |
| AC-02 | Incompatible accessory selected | Rejected | FEAT-002 | Planned |  |
| AC-03 | Shared inventory exhausted | Rejected | FEAT-002 | Planned |  |
| AC-04 | Inventory exhausted midway through reservation | Rejected | FEAT-002 | Planned |  |
| GM-01 | Compatible active game | Allowed | FEAT-002 | Planned |  |
| GM-02 | Incompatible game | Rejected | FEAT-002 | Planned |  |
| PR-01 | Add-on pricing | Correctly added | FEAT-002 | Planned |  |
| PR-02 | Replacement pricing | Correct base price selected | FEAT-002 | Planned |  |
| PR-03 | Negative pricing configuration | Rejected | FEAT-002 | Planned |  |
| PR-04 | Increased billable duration under unchanged tariff | No unintended price decrease | FEAT-002 | Planned |  |
| PR-05 | Pricing changed after confirmation | Historical quote preserved | FEAT-002 | Planned |  |
| SU-01 | Arrival within show-up window | Check-in permitted | FEAT-002 | Planned |  |
| SU-02 | Arrival outside show-up window | Manual resolution required | FEAT-002 | Planned |  |
| SH-01 | Immediate full-duration slot available | Manual shift permitted | FEAT-002 | Planned |  |
| SH-02 | Only partial duration available | Shift rejected | FEAT-002 | Planned |  |
| SH-03 | Later full-duration slot selected | Shift permitted | FEAT-002 | Planned |  |
| SH-04 | Earlier eligible alternative exists | Later selection still permitted | FEAT-002 | Planned |  |
| SH-05 | Accessory unavailable during shifted period | Shift rejected | FEAT-002 | Planned |  |
| SH-06 | Shift overlaps its own original reservation | Own reservation excluded from conflict check | FEAT-002 | Planned |  |
| SH-07 | Failed shift attempt | Original booking preserved | FEAT-002 | Planned |  |
| SH-08 | Successful shift | Unique shift UID generated | FEAT-002 | Planned |  |
| SH-09 | Second successful shift attempted | Rejected | FEAT-002 | Planned |  |
| SH-10 | Customer shifts after administrator has shifted | Rejected | FEAT-002 | Partial | Same authorization evidence as AU-02; positive customer shift is deliberately absent. Full scenario in FEAT-002. |
| SH-11 | Availability search without confirmation | Booking unchanged | FEAT-002 | Planned |  |
| SH-12 | Slot becomes unavailable before confirmation | Shift rejected | FEAT-002 | Planned |  |
| SH-13 | Show-up window expires | No automatic shift | FEAT-002 | Planned |  |
| LY-01 | Eligible paid session completed | Loyalty progress recorded | FEAT-003 | Planned |  |
| LY-02 | Cancelled booking | No playing-time reward | FEAT-003 | Planned |  |
| LY-03 | Free redeemed duration | No additional earning | FEAT-003 | Planned |  |
| LY-04 | Separate loyalty programs | Independent balances | FEAT-003 | Planned |  |
| LY-05 | Expired reward redemption | Rejected | FEAT-003 | Planned |  |
| LY-06 | Duplicate reward redemption | Rejected | FEAT-003 | Planned |  |
| CF-01 | New station type configured | No source-code change required | FEAT-002 | Planned |  |
| CF-02 | New premium game configured | No source-code change required | FEAT-002 | Planned |  |
| CF-03 | New loyalty program configured | No source-code change required | FEAT-003 | Planned |  |
| CF-04 | Invalid configuration submitted | Rejected | FEAT-002 | Planned |  |
| CF-05 | Configuration change conflicts with reservation | Explicit resolution required | FEAT-002 | Planned |  |
| AU-01 | Resource renamed | Historical records preserved | FEAT-002 | Planned |  |
| AU-02 | Unauthorized customer shift | Rejected | FEAT-002 | Partial | No customer-facing route exists (admin-only). A signed-in user with no admin grant gets 403 on every admin route; a cookie-authenticated mutation from an untrusted origin gets 403. Shift endpoint itself lands in FEAT-002. Tests: auth.spec.ts "a user without any admin grant is denied", "rejects cookie-authenticated mutations ...". |

Amendments to the table above (acceptance-tests.md): SU-02 is amended to *release and attention case* (no manual-resolution-only); PR-04 uses reserved duration, no overtime charge. SH-10 and AU-02 assert absence of customer routes.

## 2. Additional acceptance scenarios (acceptance-tests.md)

| ID | Given / when | Then | Feature | Status | Evidence / note |
|---|---|---|---|---|---|
| B01 | 20 simultaneous same station interval | one allocation, 19 conflicts, no duplicate payment | FEAT-002 | Planned |  |
| B02 | 20 distinct feasible bookings | all succeed | FEAT-002 | Planned |  |
| B03 | stock N, competing overlapping requests | <=N, maintenance deducted throughout | FEAT-002 | Planned |  |
| B04 | Redis down, competing requests | no overlap, safe degradation | FEAT-002 | Planned |  |
| B05 | zero grace, deadline passes | release + attention, no auto no-show | FEAT-002 | Planned |  |
| B06 | late arrival within grace, full interval free | full duration, original quote, shift count unchanged | FEAT-002 | Planned |  |
| B07 | next slot occupied | no shortening/overwrite, attention resolution | FEAT-002 | Planned |  |
| B08 | missed admin check-in correction | audited actual time, revalidate resources | FEAT-002 | Planned |  |
| B09 | released booking shifted | same UID, unique shift UID, one allowance | FEAT-002 | Planned |  |
| B10 | tariff changed then shift | original quote unchanged | FEAT-002 | Planned |  |
| B11 | 67 actual/60 reserved | no overtime charge, earn eligible 60 only | FEAT-002 (earn part: FEAT-003) | Planned |  |
| B12 | extra play requested | new available booking | FEAT-002 | Planned |  |
| P01 | 10min hold expires vs capture | serialized, reconcile/refund if unavailable | FEAT-003 | Planned |  |
| P02 | invalid signature/amount or replay | reject/no duplicate credit | FEAT-003 | Planned |  |
| P03 | fixed or percent cancellation | configured fee, refund capped, ledger correct | FEAT-003 | Planned |  |
| P04 | paid no-show | forfeiture only on explicit admin confirmation | FEAT-003 | Planned |  |
| P05 | duplicate refund requests | one provider intent, no over-refund | FEAT-003 | Planned |  |
| M01 | create customer | one free non-expiring default plan | FEAT-003 | Planned |  |
| M02 | compound exclusive game rule | only exact eligible membership/context allowed | FEAT-003 | Planned |  |
| M03 | multiple stackable/nonstackable plans | deterministic configured benefits, no negative total | FEAT-003 | Planned |  |
| M04 | membership expires mid-slot | deny including shift/adjustment | FEAT-003 | Planned |  |
| M05 | version changed after booking | quote/history preserved | FEAT-003 | Planned |  |
| M06 | autopay no consent/revoked | no charge | FEAT-003 | Planned |  |
| L01 | reserve then complete | consume once; earn paid reserved minutes only | FEAT-003 | Planned |  |
| L02 | reward booking no-show | reserved reward forfeited | FEAT-003 | Planned |  |
| L03 | cancel/hold expiry | release valid reservation, no expired revival | FEAT-003 | Planned |  |
| L04 | cheaper reward expensive station | allowed subject to access and coverage | FEAT-003 | Planned |  |
| L05 | premium game/accessory coverage toggled | correct line coverage, no access bypass | FEAT-003 | Planned |  |
| L06 | simultaneous redemption | no negative balance/double spend | FEAT-003 | Planned |  |
| O01 | closed weekday/overnight/holiday | correct availability/business date | FEAT-002 | Planned |  |
| O02 | stock reduction/maintenance conflicts | reject or explicit resolution | FEAT-002 | Planned |  |
| O03 | archive/restore | history intact, restore validates | FEAT-002 | Planned |  |
| O04 | calendar range/filter | consistent events across day/week/month/custom/Kanban/Gantt | FEAT-004 | Planned |  |
| O05 | daily closing and correction | reconciled cash, audit, no double count | FEAT-003 | Planned |  |
| O06 | CSV/XLSX export | scoped filters, formula-safe, correct totals | FEAT-004 | Planned |  |
| O07 | daily report retry | one logical report revision, correct business day | FEAT-004 | Planned |  |
| O08 | daily S3 backup/restore | verified checksum, isolated restore integrity, alert on failure | FEAT-004 | Planned |  |
| S01 | production admin without MFA | privileged access denied | FEAT-001 | Verified | auth.spec.ts > "mandatory MFA when NODE_ENV=production": S01 admin without MFA denied (MFA_REQUIRED) on every admin route including /me; enrollment, TOTP sign-in, step-up expiry, MFA cannot be disabled. |
| S02 | cross-tenant IDs/export/cache | no disclosure or mutation | FEAT-001 | Partial | Verified for venue/organization IDs on read and mutating routes and for audit listing (auth.spec.ts "venue scoping"). Export and cache isolation are verified when those features exist (FEAT-004/FEAT-002). |
| S03 | CSRF/injection/rate abuse | rejected safely | FEAT-001 | Partial | Verified: CSRF/origin checks, sign-in and TOTP rate limits (429), API rate limit (Redis and in-process fallback), strict DTO whitelist/field errors. Injection payload tests land with the first routes that accept free text (FEAT-002). |
| U01 | change shared token/component | all consuming screens/themes update | Frontend workstream | Deferred | Frontend theming; not a backend deliverable. Owned by the frontend workstream. |
| U02 | light/dark/system and keyboard | consistent workflows, accessible focus/contrast | Frontend workstream | Deferred | Frontend accessibility/themes; not a backend deliverable. Owned by the frontend workstream. |

## 3. Admin v1 amendment and engineering standards (IDs assigned here; the source documents have none)

| ID | Area | Requirement | Feature | Status | Evidence / note |
|---|---|---|---|---|---|
| A-01 | Scope | Fresh NestJS modular monolith; admin only; no staff hierarchy, public customer UI/API, Android, bundles or legacy port | FEAT-001 | Partial | Modular monolith scaffolded; only /api/v1/admin and /api/auth exist; no customer routes. Continues each feature. |
| A-02 | Scope | Typed OpenAPI, tenant/venue isolation | FEAT-001 | Verified | contracts/openapi.json (3.1.0) generated from Nest decorators; auth.spec.ts venue scoping tests. |
| A-03 | Booking | One exclusive station per booking, half-open intervals, atomic PostgreSQL allocation | FEAT-001 (schema), FEAT-002 | Partial | Exclusion constraint station_allocations_no_overlap verified in migrations.spec.ts (overlap rejected, adjacency allowed). Allocation service in FEAT-002. |
| A-04 | Booking | At most one accessory type and one unit per booking; shared stock across stations and the whole interval | FEAT-001 (schema), FEAT-002 | Partial | CHECK acc_alloc_booking_qty_chk (booking qty = 1) in schema. Capacity locking in FEAT-002. |
| A-05 | Booking | Online minimum lead 10 min; walk-ins allowed inside cutoff | FEAT-002 | Planned |  |
| A-06 | Booking | Checkout hold 10 min, hold <= start, durable hold UID, expiry, idempotency, late-payment reconciliation | FEAT-002 / FEAT-003 | Planned | booking_holds table + terminal-state trigger exist (FEAT-001). |
| A-07 | Billing | Reserved-duration billing, integer minor units, immutable itemized quote with policy version, no overtime charges | FEAT-002 | Planned | quotes/quote_lines are immutable (trigger test: append-only). |
| A-08 | Show-up | Configurable grace (including 0, initial 10 min); expiry releases allocations atomically and opens Attention case; no automatic no-show/refund; check-in/expiry race serialized | FEAT-002 | Planned | booking_state includes released_attention; attention_cases dedupe index exists. |
| A-09 | Show-up | Late arrival within grace: full original duration from actual arrival if all resources free; no extra charge; allowance consumption decided: does not consume (final-business-policies #4) | FEAT-002 | Planned | booking_adjustments table separate from booking_shifts. |
| A-10 | Attention | Attention cases with UID/status/actor/timestamps/resolution and job dedupe | FEAT-002 | Planned |  |
| A-11 | Shift | Later only, full duration, same station/players/game/accessory, one successful shift, stable booking UID, unique shift UID, atomic rollback | FEAT-002 | Planned | booking_shifts unique per booking + CHECK same duration/later start (schema). |
| A-12 | Cancellation | Refund less configurable fee (fixed or percentage), no-show forfeits payment after admin confirmation | FEAT-002 / FEAT-003 | Planned |  |
| A-13 | Payments | Append-only payment records, cash/UPI/Razorpay, invoices/receipts, dues, reconciliation | FEAT-003 | Planned | Tables exist; invoices/invoice_lines append-only triggers. |
| A-14 | Pricing | Precedence game > accessory > station; add-ons stack; own-price accessory replaces base but reserves station; missing price rejected; monotonic | FEAT-002 | Planned |  |
| A-15 | Membership | Separate membership rules from loyalty ledger; default free plan auto-assigned; versioned plans; compound predicates; exclusive access | FEAT-003 | Planned | membership_* tables, one default plan per venue (verified), immutable versions (trigger). |
| A-16 | Loyalty | Independent programs/ledgers, accumulation period and expiry configurable, earn only paid completed duration, atomic reserve/redeem/release/expire/adjust with idempotency | FEAT-003 | Planned | benefit_ledger append-only + unique idempotency key; reward_reservations state guard. |
| A-17 | Memberships | Renewal/autopay only with recorded consent and provider mandate; revocation; no automatic enrollment | FEAT-003 | Planned | renewal_consents table (unique mandate id). |
| A-18 | Operations | Weekly hours, overnight day, holidays, closures, maintenance conflicts identified before accepting changes | FEAT-002 | Planned | weekly_hours/schedule_exceptions tables; maintenance shares station exclusion constraint. |
| A-19 | Operations | Live floor API with allocation status, live session and attention shown separately | FEAT-002 | Planned | Route GET /live-floor published (501). |
| A-20 | Operations | Unified calendar API with filters, bounded ranges (<= 366 days), Kanban/Gantt data | FEAT-004 | Planned | Route GET /calendar published (501). |
| A-21 | Inventory | Configurable asset categories, asset UID/serial/cost/warranty/condition, links to stations/accessory pools without double counting, maintenance | FEAT-002 | Planned | Tables, unique active asset link and one-target CHECKs exist. |
| A-22 | Customers | Profiles, stable UID, contact, history; admin-managed; no payroll | FEAT-002 | Planned | customers table; contact indexes. |
| A-23 | Finance | Expenses, invoices/receipts, payment breakdown without double counting, refunds, dues, daily closing with audited corrections | FEAT-003 | Planned | Tables exist; daily_closings immutable revisions. |
| A-24 | Reporting | Daily reports by business day; analytics; CSV and XLSX exports with permission checks and formula-injection protection | FEAT-004 | Planned | export:create requires step-up (verified for refund permission path in auth.spec.ts; same mechanism). |
| A-25 | Notifications | Admin notifications for arrivals/session expiry/payment exceptions | FEAT-004 | Planned |  |
| A-26 | Archival | Soft delete/archive, restore after validation, history intact, ledgers append-only | FEAT-002 | Planned | deleted_at/deleted_by columns; partial unique indexes ignore archived rows; append-only triggers verified. |
| A-27 | Backups | Daily encrypted pg_dump to private S3, checksum, retry, alerting, restore rehearsal | FEAT-004 | Planned | backup_runs table. |
| A-28 | Engineering | Better Auth with Drizzle adapter; disable public sign-up; controlled bootstrap; mandatory production admin MFA | FEAT-001 | Verified | auth.spec.ts (sign-up disabled; MFA tests); scripts/bootstrap-admin.ts (no seeded password). |
| A-29 | Engineering | Secure HttpOnly cookies, trusted origins, CSRF/origin protection, no wildcard credentialed CORS | FEAT-001 | Verified | auth.spec.ts HttpOnly/SameSite and CSRF tests; config.spec.ts rejects wildcard origins. |
| A-30 | Engineering | Session expiry/revocation, logout, rate-limited login | FEAT-001 | Verified | auth.spec.ts sessions and rate limit tests. |
| A-31 | Engineering | Password reset with expiring single-use tokens, enumeration-resistant | FEAT-001 | Blocked | Requires an email provider that does not exist yet; endpoint intentionally inert (BLOCKERS.md B-003). Enumeration-resistant sign-in verified. |
| A-32 | Engineering | Audit append-only with actor/tenant/target/reason/correlation id; secrets redacted | FEAT-001 | Verified | migrations.spec.ts append-only; redact unit tests; sign-in/out/TOTP audited. Domain mutations audited as each feature lands. |
| A-33 | Engineering | Stable error catalog and envelope {code,message,fieldErrors,correlationId,details} | FEAT-001 | Verified | redact-and-errors.spec.ts catalog mapping; auth.spec.ts envelope + correlation header. |
| A-34 | Engineering | Config validated server-side and fail-fast; secrets only from env | FEAT-001 | Verified | config.spec.ts. |
| A-35 | Engineering | Idempotency keys for financial/booking mutations and expectedVersion optimistic concurrency | FEAT-001 (schema/contract), FEAT-002 | Partial | idempotency_keys table and version columns exist; header/field published in OpenAPI; enforcement in FEAT-002. |
| A-36 | Engineering | Redis cache/coordination only; failure fails safe | FEAT-001 / FEAT-002 | Partial | redis-and-limits.spec.ts: real Redis up, Redis down => degraded readiness, in-process rate limiting continues. Booking-allocation fail-safe test in FEAT-002. |
| A-37 | Engineering | Migration idempotency on real PostgreSQL; additive migrations; migration lock | FEAT-001 | Verified | migrations.spec.ts (second run no-op, 3 concurrent migrators, schema fingerprint unchanged). |
| A-38 | Engineering | Lint, typecheck, unit, integration, concurrency, e2e, Docker smoke as CI gates | FEAT-001 (gates defined), FEAT-004/005 | Partial | Workflow written but not executed (no runner/Docker). Local commands verified in TEST_REPORT.md. |

## 4. Final business policies (final-business-policies.md items 1-10)

| # | Policy | Feature | Status | Note |
|---|---|---|---|---|
| P-01 | Membership stacking configurable per membership; access restrictions enforced independently | FEAT-003 | Planned | |
| P-02 | Cancellation fee fixed or percentage; no-show forfeits payment | FEAT-003 | Planned | |
| P-03 | Reserve reward at booking; consume on completed gameplay | FEAT-003 | Planned | |
| P-04 | Late check-in full-duration adjustment does not consume shift allowance | FEAT-002 | Planned | |
| P-05 | Earn on eligible paid reserved duration only after completion | FEAT-003 | Planned | |
| P-06 | Reward coverage configurable per game/accessory; premium access still needs eligible membership | FEAT-003 | Planned | |
| P-07 | Confirmed no-show forfeits reserved reward hours | FEAT-003 | Planned | |
| P-08 | Preserve historical quotes; version membership rules and configurations | FEAT-002 / FEAT-003 | Partial | Immutable version/quote tables enforced by triggers (migrations.spec.ts); behaviour later. |
| P-09 | Membership must cover entire reserved gameplay period incl. shifted/adjusted interval | FEAT-003 | Planned | |
| P-10 | Mandatory MFA for production admins | FEAT-001 | Verified | auth.spec.ts MFA suite; config.spec.ts (cannot be disabled in production). |
