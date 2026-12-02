# BookMyZone — Backend Architecture & Business Rules (Admin-first)

## Final specification index (2026-12-02)
Latest approved business policies are authoritative over earlier pending-policy text. Backend final-business-policies.md governs both workstreams; proposed defaults remain explicitly subject to review. Logical schema/API are design contracts, not generated DDL/OpenAPI. Read all linked documents before implementation.
- [final-business-policies](final-business-policies.md)
- [database-schema](database-schema.md)
- [database-erd](database-erd.md)
- [api-contracts](api-contracts.md)
- [state-machines](state-machines.md)
- [membership-rule-engine](membership-rule-engine.md)
- [background-jobs](background-jobs.md)
- [security-threat-model](security-threat-model.md)
- [deployment](deployment.md)
- [error-catalog](error-catalog.md)
- [acceptance-tests](acceptance-tests.md)

**Engineering requirements (2026-12-02):** [Engineering standards](engineering-standards.md) defines the latest confirmed stack, quality gates and technical requirements; it supersedes conflicting earlier technical proposals.

**Required reading:** [Admin v1 amendment](admin-v1-amendment.md) supersedes conflicting policies below. [Complete original functional specification](functional-requirements-v1.md) preserves all baseline requirements and acceptance tests. Customer-facing flows are deferred.

**Status:** implementation specification, review required. **Source of business rules:** BMZ Business Logic & Functional Requirements Specification v1.0 (21 sections), supplemented by subsequently agreed online lead-time and checkout-hold rules. This document is not proof those features are implemented.

## Scope boundary
Build a fresh, configuration-driven **NestJS modular monolith**, not a port of the legacy Gamezone SQLite/Next.js API. V1 consumers: **admin dashboard and authorized staff only**. There are **no Android, customer portal, customer self-service, customer booking UI, SMS OTP login, or public checkout UI** deliverables in this release. Design customer identifiers and relationships cleanly to avoid a later schema rewrite, but **do not implement customer-facing endpoints yet**. Current booking unit is **one exclusive station per booking**, not multi-station bundles.

## Backend folder architecture

```text
backend/
  src/
    main.ts
    app.module.ts
    config/{configuration.ts,validation.ts}
    common/{auth,errors,guards,interceptors,pipes}
    modules/
      auth/
      organizations/
      venues/
      staff/
      customers/
      station-types/
      stations/
      games/
      accessories/
      inventory/
      policies/
      pricing/
      availability/
      bookings/
      booking-holds/
      booking-shifts/
      sessions/
      loyalty/
      payments/
      refunds/
      maintenance/
      reporting/
      audit/
    integrations/{razorpay,redis,storage,observability}
    jobs/{expiry,reconciliation,notifications}
  prisma-or-drizzle/  # select one DB toolkit by ADR; do not keep both
  test/{unit,integration,e2e,concurrency}
  Dockerfile
  .env.example
```

Prefer domain/feature modules with DTO, controller, service/use cases, repository, tests and API schema together; no default circular imports. Shared repository root may contain `frontend/`, `backend/`, `docs/`, `infra/` and `docker-compose.dev.yml`. Keep one TypeScript contract/OpenAPI source, generated API client for admin frontend.

## Runtime and AWS
- Supported pinned Node LTS and stable compatible NestJS; PostgreSQL on **Amazon RDS** is authoritative; **ElastiCache managed Redis** is performance coordination/cache, **not** the system of record.
- One **EC2 instance** running a **single production application container** bundling NestJS API, admin frontend web process, reverse proxy and process supervisor. No ECS/Kubernetes/microservices at this stage. All services local Docker Compose in development. Single EC2 application node is a known availability risk.
- Server-side Razorpay integration when online-paid booking workflow is enabled; validate signed callbacks/webhooks, amount, order ownership, payment capture, duplicate delivery and retries. Keep keys/secrets out of source, logs and Docker layers.
- S3/assets, CloudWatch structured telemetry, ECR immutable deploys, TLS, backup/restore rehearsal. Load-test rather than promise performance: initial sizing for ~300 daily users, with burst/concurrency tests.
- Enforce tenant/venue authorization from the outset. Sensitive mutations audited with actor UID and timestamp.

## Configuration contract
All values below must be server-validated, stored in a database and **versioned for history**; no resource-specific code conditionals:
- venue timezone/currency, opening hours (including overnight hours where supported), holidays and blackout periods, valid start-time grid, minimum/maximum/supported durations and advance horizon
- **online booking minimum lead time = 10 minutes**, configurable, server clock enforcement; inside 10 minutes only an authorized staff/offline-entry workflow (offline means walk-in, not network-disconnected)
- show-up/check-in grace, late-arrival treatment, no-show resolution, staff cancellation eligibility/cutoff/charges/refund behavior
- max successful shifts **currently 1** across all roles, rescheduling enabled and shift search horizon; **admin-initiated only in v1**
- station types, individual stations, max players, active status, station- and player-based duration tariffs
- games and accessories, compatible stations, shared accessory stock, maximum units per booking, add-on vs replace-base price behavior
- independently configured loyalty programs: duration thresholds, free duration, periods, repeatability, eligibility, exclusions, expiry and redemption rules
- future customer-side policies can exist as schema only; no customer UI/API features in current milestone
- hold expiry, max active holds per actor/session, failed-payment handling and reconciliation if online checkout is enabled

Never silently apply an invalid setting or allow policy edits to modify historical confirmed quotations.

## Resource and booking invariants
1. Booking reserves one exclusive physical station over `[start, end)`; unused player seats are **not** a separate sellable station. Adjacent non-overlapping bookings allowed.
2. All requested time must lie in permitted availability; continuous overlapping reservations, valid holds, maintenance and blocked periods count. Resources must be active and compatible; player count and each accessory quantity must be valid.
3. Shared accessory stock checked throughout the whole period across all station reservations, not just at start.
4. Never trust a cached availability response for final allocation. PostgreSQL transaction/constraints/row-locking protect against concurrent double reservations. Redis failure must fail safe, not double-book.
5. Validate server-side before mutation. An error never leaves partial booking allocations. Permanent booking UID; immutable session, audit and shift history.
6. States distinct: `available` (computed), `in_process` (durable temporary checkout hold), `booked` (confirmed), `offline` (disabled/maintenance). A hold is **not** a confirmed booking.
7. Staff can record walk-ins inside the online cutoff; the cutoff does not excuse overlaps or payment/inventory constraints.
8. No bundles, auto-shifting, automatically shortened reservations or speculative inventory allocation.

## Manual shifting
- Only **authorized admin** in current release; role permission structure future-compatible, but no customer action/API.
- A manually chosen later full-duration interval; show earlier candidates and later eligible candidates, don't force immediate next slot.
- Search can show full/partial/unavailable, **only full original duration** eligible; retain station, players, game and accessories.
- Confirm with a server transaction excluding the booking from its own overlap check. Re-check resources, inventory and policy at confirmation; preserve original on failure.
- **One successful shift maximum** for the booking; failed searches and attempts do not consume allowance; no admin bypass.
- Keep original booking UID, append unique shift-event UID, old/new times, actor, reason, timestamp. No automatic reschedule; if unavailable admin may find another future slot or cancel.
- For live/check-in/completed/cancelled/no-show booking, refuse normal shift.

## Pricing
- Prices vary by player count and duration; configurable half-hour and hourly pricing is **not assumed linear**. Missing active price is an error unless explicitly configured fallback.
- Deterministic precedence: game own/replacement > accessory own/replacement > station base; eligible add-ons stack. Multiple replacement conflicts require a deterministic approved rule.
- Use integer minor units (INR paise), price-item lines, tax/discount provenance, quote and applicable policy version snapshots. Reject negative/non-finite values.
- **Monotonic invariant:** for the same unchanged tariff the amount must not drop merely because measured billable time increases. Reserved-duration vs actual-time basis and rounding remain product decisions. Do not freeze an arbitrary policy as permanent truth.

## Sessions, loyalty and history
- Record scheduled vs actual arrival, start, end, played time, billable time independently. Configurable show-up policy, administrator resolution of late check-in and no-show.
- Completion/check-in/cancellation idempotent; do not consume others' future reservations for overruns.
- Multiple independent loyalty programs stored as data, stable customer UIDs, eligibility and repeatability, ledgers for earn/redeem/expire/release/adjust, history-preserving policy snapshots. Only eligible **paid completed** duration earns; no reward for waiting, cancelled, no-show or redeemed free time.
- Refund, higher-price redemption, addon coverage, loyalty event timing, exact month lock/expiry and shift repricing must be explicitly decided before enabling relevant feature.

## Admin API and test requirements
- Versioned `/api/v1/admin` APIs for authentication, staff roles, venues/policies, stations/types, games/accessories/inventory, pricing, availability, bookings/holds, check-in/sessions, manual shifts, cancellations, payments, loyalty, audit/reporting.
- OpenAPI, machine-readable validation errors, auth + venue scoped permissions for every route. Admin billing and loyalty actions server-authoritative.
- Test station exclusivity/adjacency, overlaps with holds, shared accessory depletion, 10-minute exact boundary, walk-in exceptions, invalid pricing, duration monotonicity, shifts (late and non-immediate, only full, one success, stable UID, failed rollback), show-up grace, loyalty idempotency/expiry, duplicate webhook, Redis failure, migration idempotency, tenant isolation.
- Docker smoke test, typecheck, lint, integration and concurrency tests as CI gates. Keep backend PR focused; do not include frontend UI implementation.

## Explicit pending decisions
Payment collection and reservation lifecycle for **staff-entered** bookings (pay now vs pay later), hold timeout, duration billing/rounding, late check-in duration, show-up expiry, refunds/no-show charges, shift repricing, customer self-service (out of scope), loyalty cross-resource/addon coverage and policy effective dates. Mark unknowns as decisions rather than guessing.
