# Requirements traceability

Status vocabulary: **Verified** = implemented and covered by a passing automated test whose name is cited; **Partial** = only the cited part is implemented/tested; **Planned** = assigned to a later feature, nothing claimed; **Deferred** = outside the backend workstream; **Blocked** = cannot be done without an external dependency.

Evidence paths are relative to `backend/`. Status is updated only when a test has actually run and passed (see TEST_REPORT.md). Authority order: final-business-policies.md, admin-v1-amendment.md, engineering-standards.md, then the original specification.

## 1. Original functional specification (functional-requirements-v1.md section 18)

| ID | Scenario | Expected | Feature | Status | Evidence / note |
|---|---|---|---|---|---|
| BK-01 | Valid station reservation | Booking confirmed | FEAT-002 | Verified | integration/booking-engine.spec.ts > "books a cash slot (confirmed), rejects the same and overlapping slots, allows adjacent ones". |
| BK-02 | Overlapping station reservation | Rejected | FEAT-002 | Verified | integration/booking-engine.spec.ts same test (same slot and four partial overlaps all 409 STATION_CONFLICT); concurrency/booking-concurrency.spec.ts same-slot (20 concurrent). |
| BK-03 | Adjacent non-overlapping reservations | Allowed | FEAT-002 | Verified | integration/booking-engine.spec.ts same test (back-to-back bookings before and after succeed); concurrency/booking-concurrency.spec.ts adjacent chain of 10 concurrent bookings all succeed. |
| BK-04 | Player count exceeds capacity | Rejected | FEAT-002 | Verified | integration/booking-engine.spec.ts > "validates players, duration grid, lead time and inactive resources..." (INVALID_PLAYER_COUNT). |
| BK-05 | Inactive station selected | Rejected | FEAT-002 | Verified | integration/booking-engine.spec.ts same test (deactivated station gives RESOURCE_INACTIVE). |
| BK-06 | Invalid booking duration | Rejected | FEAT-002 | Verified | integration/booking-engine.spec.ts same test (50 min on a 15 min grid gives INVALID_DURATION); integration/catalog-and-config.spec.ts > "missing price is PRICE_MISSING" (40 min). |
| BK-07 | Missing required price | Rejected | FEAT-002 | Verified | integration/catalog-and-config.spec.ts > "missing price is PRICE_MISSING, never zero"; unit/pricing.spec.ts > "missing price raises PRICE_MISSING". |
| AC-01 | Compatible accessory available | Allowed | FEAT-002 | Verified | integration/booking-engine.spec.ts > "shared accessory stock is checked across the whole interval...". |
| AC-02 | Incompatible accessory selected | Rejected | FEAT-002 | Verified | integration/catalog-and-config.spec.ts > "games and accessories carry compatible stations..." (INCOMPATIBLE_ACCESSORY). |
| AC-03 | Shared inventory exhausted | Rejected | FEAT-002 | Verified | integration/booking-engine.spec.ts > shared accessory test (third unit rejected with ACCESSORY_STOCK_EXHAUSTED); concurrency/booking-concurrency.spec.ts accessory stock 5 across 20 stations (5 succeed, 15 rejected). |
| AC-04 | Inventory exhausted midway through reservation | Rejected | FEAT-002 | Verified | integration/booking-engine.spec.ts same test: the third booking starts when only one other booking overlaps its start, but the whole interval needs a third unit, so it is rejected; accessory maintenance also deducts stock. |
| GM-01 | Compatible active game | Allowed | FEAT-002 | Verified | integration/catalog-and-config.spec.ts > "games and accessories carry compatible stations..." (compatible game quotes). |
| GM-02 | Incompatible game | Rejected | FEAT-002 | Verified | integration/catalog-and-config.spec.ts same test (INCOMPATIBLE_GAME 422). |
| PR-01 | Add-on pricing | Correctly added | FEAT-002 | Verified | unit/pricing.spec.ts > "game priced own replaces the station charge...; add-ons stack" (integer paise). |
| PR-02 | Replacement pricing | Correct base price selected | FEAT-002 | Verified | unit/pricing.spec.ts same test and "prefers a station price over the station type price". |
| PR-03 | Negative pricing configuration | Rejected | FEAT-002 | Verified | unit/pricing.spec.ts > "tariff validation" (negative/fractional rejected); integration/catalog-and-config.spec.ts > "pricing: rejects non-monotonic and fractional tariffs" (400 INVALID_CONFIG). |
| PR-04 | Increased billable duration under unchanged tariff | No unintended price decrease | FEAT-002 | Verified | unit/pricing.spec.ts > "rejects a longer duration that costs less"; integration/catalog-and-config.spec.ts pricing test; integration/booking-lifecycle.spec.ts > "check-in opens at the scheduled start..." (session ran 15 min over: no overtime charge, total unchanged). |
| PR-05 | Pricing changed after confirmation | Historical quote preserved | FEAT-002 | Verified | integration/catalog-and-config.spec.ts > "a historical quote keeps its price after a new tariff is published". |
| SU-01 | Arrival within show-up window | Check-in permitted | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "check-in opens at the scheduled start, is idempotent, and completion is idempotent without overtime billing". |
| SU-02 | Arrival outside show-up window | Manual resolution required | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "after the show-up deadline the booking is released to attention..." (SHOWUP_EXPIRED, attention case, no allocation). |
| SH-01 | Immediate full-duration slot available | Manual shift permitted | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "allows exactly one full-duration shift, keeps price and duration, logs the event, rejects a second". |
| SH-02 | Only partial duration available | Shift rejected | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "rejects partial-only slots (SHIFT_PARTIAL_ONLY), busy slots, earlier starts, stale versions". |
| SH-03 | Later full-duration slot selected | Shift permitted | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts shift test (shift to +120 min accepted). |
| SH-04 | Earlier eligible alternative exists | Later selection still permitted | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts shift test: slots between the original start and +120 min were free (search returns them as full) and the later selection was still accepted; no automatic selection exists. |
| SH-05 | Accessory unavailable during shifted period | Shift rejected | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "search changes nothing; a shift may overlap its own original interval; an accessory shortage at the target start rejects the shift..." (ACCESSORY_STOCK_EXHAUSTED, booking preserved). |
| SH-06 | Shift overlaps its own original reservation | Own reservation excluded from conflict check | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts same test (shift to +30 min overlapping its own original interval accepted). |
| SH-07 | Failed shift attempt | Original booking preserved | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts partial-only test (shiftCount stays 0) and the accessory-shortage test (version, interval and both allocations unchanged). |
| SH-08 | Successful shift | Unique shift UID generated | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts shift test (shiftUid returned, one booking_shifts row, one audit event). |
| SH-09 | Second successful shift attempted | Rejected | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts shift test (second shift gives SHIFT_LIMIT); concurrency/booking-concurrency.spec.ts 10 concurrent shifts: exactly 1 success (measured). |
| SH-10 | Customer shifts after administrator has shifted | Rejected | FEAT-002 | Partial | Same authorization evidence as AU-02; positive customer shift is deliberately absent (admin-only scope). A second shift by an administrator is rejected with SHIFT_LIMIT (see SH-09). |
| SH-11 | Availability search without confirmation | Booking unchanged | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts additional scenarios test (shift-search leaves version and shiftCount unchanged); integration/booking-engine.spec.ts > "availability search reports full, partial and unavailable slots without allocating". |
| SH-12 | Slot becomes unavailable before confirmation | Shift rejected | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts partial-only test (busy target gives STATION_CONFLICT at confirmation time); concurrency/booking-concurrency.spec.ts booking vs maintenance race. |
| SH-13 | Show-up window expires | No automatic shift | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "after the show-up deadline..." (released_attention, shiftCount 0, no automatic shift). |
| LY-01 | Eligible paid session completed | Loyalty progress recorded | FEAT-003 | Planned |  |
| LY-02 | Cancelled booking | No playing-time reward | FEAT-003 | Planned |  |
| LY-03 | Free redeemed duration | No additional earning | FEAT-003 | Planned |  |
| LY-04 | Separate loyalty programs | Independent balances | FEAT-003 | Planned |  |
| LY-05 | Expired reward redemption | Rejected | FEAT-003 | Planned |  |
| LY-06 | Duplicate reward redemption | Rejected | FEAT-003 | Planned |  |
| CF-01 | New station type configured | No source-code change required | FEAT-002 | Verified | Every FEAT-002 spec creates its station type, stations and customer through POST /station-types, /stations, /customers (createFixture in test/helpers/fixture.ts); no code change per type. |
| CF-02 | New premium game configured | No source-code change required | FEAT-002 | Partial | Games are created and linked to stations through the API (integration/catalog-and-config.spec.ts games test); price mode own/addon covered by unit/pricing.spec.ts; a priced premium game end to end through HTTP is not yet tested. |
| CF-03 | New loyalty program configured | No source-code change required | FEAT-003 | Planned |  |
| CF-04 | Invalid configuration submitted | Rejected | FEAT-002 | Verified | integration/catalog-and-config.spec.ts > pricing and policy tests (invalid payloads give 400 INVALID_CONFIG/INVALID_INPUT). |
| CF-05 | Configuration change conflicts with reservation | Explicit resolution required | FEAT-002 | Verified | integration/catalog-and-config.spec.ts > "schedule: bookings outside hours are rejected and a conflicting schedule needs explicit resolution" (409 CONFIG_BOOKING_CONFLICT, then acknowledged publish, existing booking untouched). |
| AU-01 | Resource renamed | Historical records preserved | FEAT-002 | Verified | integration/catalog-and-config.spec.ts > "renaming a resource preserves history..." (quote snapshot keeps old label, audit before/after). |
| AU-02 | Unauthorized customer shift | Rejected | FEAT-002 | Partial | No customer-facing route exists (admin-only). A signed-in user with no admin grant gets 403 on every admin route; a cookie-authenticated mutation from an untrusted origin gets 403. Shift endpoint itself lands in FEAT-002. Tests: auth.spec.ts "a user without any admin grant is denied", "rejects cookie-authenticated mutations ...". |

Amendments to the table above (acceptance-tests.md): SU-02 is amended to *release and attention case* (no manual-resolution-only); PR-04 uses reserved duration, no overtime charge. SH-10 and AU-02 assert absence of customer routes.

## 2. Additional acceptance scenarios (acceptance-tests.md)

| ID | Given / when | Then | Feature | Status | Evidence / note |
|---|---|---|---|---|---|
| B01 | 20 simultaneous same station interval | one allocation, 19 conflicts, no duplicate payment | FEAT-002 | Partial | concurrency/booking-concurrency.spec.ts same-slot-20 (real Redis and Redis down): 1 x 201, 19 x 409 STATION_CONFLICT, one active allocation, one booking row. Payments do not exist yet, so the "no duplicate payment" half is FEAT-003. |
| B02 | 20 distinct feasible bookings | all succeed | FEAT-002 | Verified | concurrency/booking-concurrency.spec.ts distinct-20 (20 x 201) in both suites. |
| B03 | stock N, competing overlapping requests | <=N, maintenance deducted throughout | FEAT-002 | Verified | concurrency/booking-concurrency.spec.ts accessory-stock5-20 (exactly 5 succeed); integration/booking-engine.spec.ts accessory maintenance deducts stock. |
| B04 | Redis down, competing requests | no overlap, safe degradation | FEAT-002 | Verified | concurrency/booking-concurrency.spec.ts "Redis down" suite (REDIS_URL unreachable): all scenarios pass with no overlap. |
| B05 | zero grace, deadline passes | release + attention, no auto no-show | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "zero grace allows check-in only at the start instant and sweeps expire due bookings" (released_attention, attention case, no automatic no-show). |
| B06 | late arrival within grace, full interval free | full duration, original quote, shift count unchanged | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "late-arrival adjustment grants the full original duration from arrival and does not consume the shift" (original quote total, shiftCount 0). |
| B07 | next slot occupied | no shortening/overwrite, attention resolution | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "adjustment fails (no shortening, no overlap)..." (STATION_CONFLICT, booking unchanged); attention resolution test. |
| B08 | missed admin check-in correction | audited actual time, revalidate resources | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "after the show-up deadline..." recovery (reason required, audited booking.checkin_recovered) and "recovery fails with STATION_CONFLICT...". |
| B09 | released booking shifted | same UID, unique shift UID, one allowance | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts > "a released booking is shifted through attention resolution..." (same booking id and reference, one shift event). |
| B10 | tariff changed then shift | original quote unchanged | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts same test (tariff republished at 3.6x before the shift; booking total unchanged). |
| B11 | 67 actual/60 reserved | no overtime charge, earn eligible 60 only | FEAT-002 (earn part: FEAT-003) | Partial | integration/booking-lifecycle.spec.ts check-in/complete test: 75 actual vs 60 reserved, no overtime charge, attention case overrun. The "earn eligible 60 only" half is FEAT-003. |
| B12 | extra play requested | new available booking | FEAT-002 | Partial | A new booking for the next slot is an ordinary createBooking (BK-03); there is no dedicated extra-play flow or test. |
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
| O01 | closed weekday/overnight/holiday | correct availability/business date | FEAT-002 | Partial | Opening-hours enforcement verified: integration/catalog-and-config.spec.ts schedule test (OUTSIDE_WORKING_HOURS) and unit/booking-rules.spec.ts > "time zone handling" (overnight window, closed exception day, Asia/Kolkata). Availability search applies hours but has no HTTP test; business-date reporting is FEAT-004. |
| O02 | stock reduction/maintenance conflicts | reject or explicit resolution | FEAT-002 | Verified | integration/booking-engine.spec.ts shared accessory test (total quantity cannot drop below future reservations: CONFIG_BOOKING_CONFLICT) and maintenance tests (STATION_CONFLICT both directions). |
| O03 | archive/restore | history intact, restore validates | FEAT-002 | Verified | integration/catalog-and-config.spec.ts > "archive is blocked while future bookings depend on the resource; restore revalidates uniqueness". |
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
| A-03 | Booking | One exclusive station per booking, half-open intervals, atomic PostgreSQL allocation | FEAT-001 (schema), FEAT-002 | Verified | integration/booking-engine.spec.ts and concurrency/booking-concurrency.spec.ts: half-open intervals, DB exclusion constraint is the arbiter (23P01 mapped to STATION_CONFLICT), 20-way race measured. |
| A-04 | Booking | At most one accessory type and one unit per booking; shared stock across stations and the whole interval | FEAT-001 (schema), FEAT-002 | Verified | integration/booking-engine.spec.ts shared accessory test; concurrency/booking-concurrency.spec.ts accessory stock 5; stock is checked over the whole interval under a row lock (stock.ts peakUsage, unit/booking-rules.spec.ts). |
| A-05 | Booking | Online minimum lead 10 min; walk-ins allowed inside cutoff | FEAT-002 | Verified | integration/booking-engine.spec.ts > "validates players, duration grid, lead time...; staff walk-in overrides lead time". |
| A-06 | Booking | Checkout hold 10 min, hold <= start, durable hold UID, expiry, idempotency, late-payment reconciliation | FEAT-002 / FEAT-003 | Partial | integration/booking-engine.spec.ts hold tests: expiry min(created+10 min, start), lazy expiry frees the slot, release, late capture raises PAYMENT_STATE_CONFLICT and never confirms; idempotency verified. Payment orders and provider reconciliation are FEAT-003. |
| A-07 | Billing | Reserved-duration billing, integer minor units, immutable itemized quote with policy version, no overtime charges | FEAT-002 | Verified | integration/catalog-and-config.spec.ts historical quote test; quotes/quote_lines immutable (migrations.spec.ts); integration/booking-lifecycle.spec.ts no overtime charge; integer paise (unit/pricing.spec.ts). |
| A-08 | Show-up | Configurable grace (including 0, initial 10 min); expiry releases allocations atomically and opens Attention case; no automatic no-show/refund; check-in/expiry race serialized | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts show-up tests; concurrency/booking-concurrency.spec.ts check-in vs sweep race (inside grace: 1 session; after deadline: 0 sessions, 1 attention case, 0 allocations). |
| A-09 | Show-up | Late arrival within grace: full original duration from actual arrival if all resources free; no extra charge; allowance consumption decided: does not consume (final-business-policies #4) | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts adjustment test (does not consume shift allowance, no extra charge). |
| A-10 | Attention | Attention cases with UID/status/actor/timestamps/resolution and job dedupe | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts attention tests (case opened once per booking, dedupe key, resolve with explicit action, actor/time recorded). Notifications are FEAT-004. |
| A-11 | Shift | Later only, full duration, same station/players/game/accessory, one successful shift, stable booking UID, unique shift UID, atomic rollback | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts shift tests; concurrency/booking-concurrency.spec.ts 10 concurrent shifts (1 success); same booking id, unique shift id, full duration, rollback on failure. |
| A-12 | Cancellation | Refund less configurable fee (fixed or percentage), no-show forfeits payment after admin confirmation | FEAT-002 / FEAT-003 | Partial | Cancellation preview/cancel and no-show state transitions verified (integration/booking-lifecycle.spec.ts); fee math unit/booking-rules.spec.ts (fixed XOR percent, half-up, cap, refunds subtracted). Refund execution, payment forfeiture ledger are FEAT-003. |
| A-13 | Payments | Append-only payment records, cash/UPI/Razorpay, invoices/receipts, dues, reconciliation | FEAT-003 | Planned | Tables exist; invoices/invoice_lines append-only triggers. |
| A-14 | Pricing | Precedence game > accessory > station; add-ons stack; own-price accessory replaces base but reserves station; missing price rejected; monotonic | FEAT-002 | Verified | unit/pricing.spec.ts (precedence, add-ons stack, own replaces base, missing price rejected, monotonic) and integration/catalog-and-config.spec.ts pricing tests. |
| A-15 | Membership | Separate membership rules from loyalty ledger; default free plan auto-assigned; versioned plans; compound predicates; exclusive access | FEAT-003 | Planned | membership_* tables, one default plan per venue (verified), immutable versions (trigger). |
| A-16 | Loyalty | Independent programs/ledgers, accumulation period and expiry configurable, earn only paid completed duration, atomic reserve/redeem/release/expire/adjust with idempotency | FEAT-003 | Planned | benefit_ledger append-only + unique idempotency key; reward_reservations state guard. |
| A-17 | Memberships | Renewal/autopay only with recorded consent and provider mandate; revocation; no automatic enrollment | FEAT-003 | Planned | renewal_consents table (unique mandate id). |
| A-18 | Operations | Weekly hours, overnight day, holidays, closures, maintenance conflicts identified before accepting changes | FEAT-002 | Partial | Weekly hours, overnight, closed-day exceptions (unit/booking-rules.spec.ts), schedule conflict detection and acknowledgement (integration/catalog-and-config.spec.ts), maintenance conflicts (integration/booking-engine.spec.ts). Exceptions are not exercised through HTTP. |
| A-19 | Operations | Live floor API with allocation status, live session and attention shown separately | FEAT-002 | Partial | GET /live-floor implemented; integration/booking-lifecycle.spec.ts asserts attention is reported separately. Allocation/session fields are not asserted in a dedicated test. |
| A-20 | Operations | Unified calendar API with filters, bounded ranges (<= 366 days), Kanban/Gantt data | FEAT-004 | Planned | Route GET /calendar published (501). |
| A-21 | Inventory | Configurable asset categories, asset UID/serial/cost/warranty/condition, links to stations/accessory pools without double counting, maintenance | FEAT-002 | Partial | Asset categories, assets and maintenance by asset implemented with the generic catalog CRUD; no asset-specific test yet (maintenance on station and accessory is tested). |
| A-22 | Customers | Profiles, stable UID, contact, history; admin-managed; no payroll | FEAT-002 | Partial | Customer CRUD, phone/email normalization, search and pagination (integration/catalog-and-config.spec.ts). Per-customer booking history filter exists (GET /bookings?customerId=) but is untested. |
| A-23 | Finance | Expenses, invoices/receipts, payment breakdown without double counting, refunds, dues, daily closing with audited corrections | FEAT-003 | Planned | Tables exist; daily_closings immutable revisions. |
| A-24 | Reporting | Daily reports by business day; analytics; CSV and XLSX exports with permission checks and formula-injection protection | FEAT-004 | Planned | export:create requires step-up (verified for refund permission path in auth.spec.ts; same mechanism). |
| A-25 | Notifications | Admin notifications for arrivals/session expiry/payment exceptions | FEAT-004 | Planned |  |
| A-26 | Archival | Soft delete/archive, restore after validation, history intact, ledgers append-only | FEAT-002 | Partial | integration/catalog-and-config.spec.ts archive/restore (blocked by future bookings, restore revalidates uniqueness). Ledger append-only verified in FEAT-001. |
| A-27 | Backups | Daily encrypted pg_dump to private S3, checksum, retry, alerting, restore rehearsal | FEAT-004 | Planned | backup_runs table. |
| A-28 | Engineering | Better Auth with Drizzle adapter; disable public sign-up; controlled bootstrap; mandatory production admin MFA | FEAT-001 | Verified | auth.spec.ts (sign-up disabled; MFA tests); scripts/bootstrap-admin.ts (no seeded password). |
| A-29 | Engineering | Secure HttpOnly cookies, trusted origins, CSRF/origin protection, no wildcard credentialed CORS | FEAT-001 | Verified | auth.spec.ts HttpOnly/SameSite and CSRF tests; config.spec.ts rejects wildcard origins. |
| A-30 | Engineering | Session expiry/revocation, logout, rate-limited login | FEAT-001 | Verified | auth.spec.ts sessions and rate limit tests. |
| A-31 | Engineering | Password reset with expiring single-use tokens, enumeration-resistant | FEAT-001 | Blocked | Requires an email provider that does not exist yet; endpoint intentionally inert (BLOCKERS.md B-003). Enumeration-resistant sign-in verified. |
| A-32 | Engineering | Audit append-only with actor/tenant/target/reason/correlation id; secrets redacted | FEAT-001 | Verified | migrations.spec.ts append-only; redact unit tests; sign-in/out/TOTP audited. Domain mutations audited as each feature lands. |
| A-33 | Engineering | Stable error catalog and envelope {code,message,fieldErrors,correlationId,details} | FEAT-001 | Verified | redact-and-errors.spec.ts catalog mapping; auth.spec.ts envelope + correlation header. |
| A-34 | Engineering | Config validated server-side and fail-fast; secrets only from env | FEAT-001 | Verified | config.spec.ts. |
| A-35 | Engineering | Idempotency keys for financial/booking mutations and expectedVersion optimistic concurrency | FEAT-001 (schema/contract), FEAT-002 | Verified | integration/booking-engine.spec.ts > "Idempotency-Key: replay returns the original response, a changed payload is IDEMPOTENCY_MISMATCH, and the key is required"; concurrency/booking-concurrency.spec.ts 20 concurrent same-key requests give one booking; expectedVersion: integration/catalog-and-config.spec.ts, integration/booking-lifecycle.spec.ts. Payment routes in FEAT-003 reuse IdempotencyService. |
| A-36 | Engineering | Redis cache/coordination only; failure fails safe | FEAT-001 / FEAT-002 | Verified | concurrency/booking-concurrency.spec.ts "Redis down" suite and integration/booking-engine.spec.ts: the booking path does not depend on Redis at all; PostgreSQL constraints and row locks are the only guard. |
| A-37 | Engineering | Migration idempotency on real PostgreSQL; additive migrations; migration lock | FEAT-001 | Verified | migrations.spec.ts (second run no-op, 3 concurrent migrators, schema fingerprint unchanged). |
| A-38 | Engineering | Lint, typecheck, unit, integration, concurrency, e2e, Docker smoke as CI gates | FEAT-001 (gates defined), FEAT-004/005 | Partial | Workflow written but not executed (no runner/Docker). Local commands verified in TEST_REPORT.md. |

## 4. Final business policies (final-business-policies.md items 1-10)

| # | Policy | Feature | Status | Note |
|---|---|---|---|---|
| P-01 | Membership stacking configurable per membership; access restrictions enforced independently | FEAT-003 | Planned | |
| P-02 | Cancellation fee fixed or percentage; no-show forfeits payment | FEAT-003 | Planned | |
| P-03 | Reserve reward at booking; consume on completed gameplay | FEAT-003 | Planned | |
| P-04 | Late check-in full-duration adjustment does not consume shift allowance | FEAT-002 | Verified | integration/booking-lifecycle.spec.ts adjustment test (shift still allowed afterwards). |
| P-05 | Earn on eligible paid reserved duration only after completion | FEAT-003 | Planned | |
| P-06 | Reward coverage configurable per game/accessory; premium access still needs eligible membership | FEAT-003 | Planned | |
| P-07 | Confirmed no-show forfeits reserved reward hours | FEAT-003 | Planned | |
| P-08 | Preserve historical quotes; version membership rules and configurations | FEAT-002 / FEAT-003 | Partial | Quotes and tariff/policy versions: immutable and preserved (migrations.spec.ts triggers; catalog-and-config.spec.ts historical quote test; booking-lifecycle.spec.ts shift keeps quote). Membership rule versions are FEAT-003. |
| P-09 | Membership must cover entire reserved gameplay period incl. shifted/adjusted interval | FEAT-003 | Planned | |
| P-10 | Mandatory MFA for production admins | FEAT-001 | Verified | auth.spec.ts MFA suite; config.spec.ts (cannot be disabled in production). |
