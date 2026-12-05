# Implementation plan

Source of truth: docs/backend/README.md, final-business-policies.md, admin-v1-amendment.md, engineering-standards.md (in that order of authority for conflicts). Greenfield NestJS modular monolith, TypeScript strict, PostgreSQL (authoritative), Drizzle, Better Auth, Redis (coordination only), Razorpay mock adapter, OpenAPI. Admin only; no customer routes.

## Repository layout
```
backend/                NestJS app (src/, test/, drizzle/, scripts/, Dockerfile)
contracts/openapi.json  Published API contract (generated, committed)
docker-compose.dev.yml  Local dependencies (not executed here)
.github/workflows/ci.yml  CI gates (not executed here)
infra/                  Deployment assets (placeholder)
docs/backend/           Specifications (unchanged)
*.md at root            REQUIREMENTS_TRACEABILITY, IMPLEMENTATION_PLAN, IMPLEMENTATION_PROGRESS, DECISIONS, BLOCKERS, TEST_REPORT, FINAL_VERIFICATION
```

## Work breakdown

| Feature | Scope | Status |
|---|---|---|
| FEAT-001 | Read all specs; real PostgreSQL/Redis; docs; scaffold; full-domain Drizzle schema and migrations; Better Auth + RBAC + venue scoping + production MFA + step-up; audit; error catalog; OpenAPI of all planned routes | Done (see IMPLEMENTATION_PROGRESS.md) |
| FEAT-002 | Catalog/config CRUD (station types, stations, games, accessories, assets, maintenance, policies, schedule, pricing versions); pricing engine; availability; quotes; bookings and holds with PostgreSQL allocation; manual shift; check-in, sessions, show-up expiry, attention cases; cancellation preview/cancel and no-show; idempotency keys; live floor | Done (staff access management moved to FEAT-004, BLOCKERS B-008) |
| FEAT-003 | Membership and loyalty rule engine, ledgers, rewards; payments (provider interface, mock Razorpay, signed webhook), refunds with step-up, cancellation fees, expenses, invoices, daily closing | Planned |
| FEAT-004 | Durable jobs and outbox worker; reports and exports; calendar; backups and restore rehearsal; Dockerfile/compose/CI verification; observability; threat-model mapping | Done (gaps in BLOCKERS B-014; Docker and CI still unexecuted) |
| FEAT-005 | Playwright (API-level) e2e; acceptance suite tagged by requirement ID; run and record all suites; FINAL_VERIFICATION.md | Planned |

## Architecture rules in force
1. Every business route is under `/api/v1/admin/venues/:venueId/...`, declares `@RequirePermission`, and is covered by the global guard (deny by default).
2. PostgreSQL decides allocation: exclusion constraint for stations, row locks in stable UUID order for accessory stock, bounded retry on serialization/deadlock. Redis never grants anything.
3. Money is integer minor units; configuration and rule changes create new immutable versions; quotes snapshot the versions used.
4. Every mutation records an audit event in the same transaction (`AuditService.record(input, tx)`), with actor, venue, reason and correlation id.
5. External calls (payment provider, storage) happen outside DB transactions with a durable intent row.
6. A feature that implements a planned route replaces its entry in `src/contracts/planned-routes.ts` with a real controller, regenerates `contracts/openapi.json`, and updates REQUIREMENTS_TRACEABILITY.md with the test names that prove it.

## Module extension points (created in FEAT-001)
- `src/modules/auth/` (guard, RBAC matrix, Better Auth factory, bootstrap), `src/modules/audit/`, `src/modules/venues/`, `src/modules/health/`.
- `src/db/schema/*.ts` is complete for the logical schema; FEAT-002..004 add repositories and services on top. New schema changes are additive migrations (`npm run db:generate`; never rewrite 0000-0002).
- Empty module directories from the README layout (organizations, stations, bookings, and so on) are created by the feature that owns them, each with dto/controller/service/repository/tests.
- Test helpers: `test/helpers/test-app.ts` (isolated database per file, `startHarness`, `seedTenant`, cookie-jar `Client`) and `test/helpers/totp.ts`.
