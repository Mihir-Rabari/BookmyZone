# Frontend implementation progress

| Feature | Status | Notes |
|---|---|---|
| FEAT-001 Foundation | done | Tokens, theme, icons, shared UI, API client plus mock, auth, shell, route files |
| FEAT-002 Operations | done | Overview, live floor, calendar/kanban/gantt, attention, bookings, sessions |
| FEAT-003 Customers, memberships, loyalty | done | Rule builder with server preview, consent, ledger |
| FEAT-004 Resources and configuration | done | Catalog CRUD, inventory, maintenance, pricing, hours, settings |
| FEAT-005 Finance, reports, audit | done | Payments, refunds, expenses, daily closing, reports, exports, audit |
| FEAT-006 Integration and release | done with documented gaps | Published OpenAPI adopted, wire adapter, cross-route e2e, audits |

## What is verified (FEAT-006)
* `npm run lint`, `npm run typecheck`, `npm run test` (vitest), `npm run build`, `npm run check:bundle`, `npx playwright test` (all specs).
* `e2e/release.spec.ts`: all 28 routes x light/dark x 1440/820/390 with screenshots in `frontend/e2e/screenshots` (git-ignored), zero console errors, zero failed requests, axe serious/critical clean, no page-level horizontal overflow; keyboard tab order and focus ring; dialog focus trap, Escape, focus restore; theme without flash; runtime token propagation; 401 session expiry; double-click submit creates one record.
* Contract: `src/lib/api/contract.test.ts` (client endpoints vs OpenAPI paths, exact known-drift list) and `src/lib/api/wire/wire.test.ts` (ajv against published schemas).
* Audit: no TODO/FIXME/lorem in src, no hex outside tokens (`check-no-hex`), mock code absent from the production bundle.

## Real-backend readiness
Auth, venue list, catalog CRUD (station types, stations, games, accessories, assets, asset categories, customers, maintenance) are mapped to the published contract. The rest is blocked on the backend or on config mapping: see `BLOCKERS.md` B-004 to B-008. The mock adapter remains dev/test only.

## Continuation checkpoint
1. B-004 done (D-016, `wire/config.ts`). Remaining config gaps are listed in BLOCKERS B-004. `KNOWN_DRIFT` now holds only the B-005 endpoints.
2. When the backend implements planned endpoints, copy its `contracts/openapi.json` to `frontend/contracts/openapi.json`, run `npm run api:generate`, and replace hand-typed zod schemas module by module (planned DTOs in `src/lib/api/schemas.ts`).
3. Run `cd frontend && npm run lint && npm run typecheck && npm run test && npm run build && npm run check:bundle && npx playwright test`.

## Round 2, FEAT-001 (backend independent fixes)
* E2E runs on `next build` + `next start` of a dedicated e2e target (`npm run build:e2e`, dist dir `.next-e2e`, `BMZ_E2E=1`); retries 0; only test-caused aborted prefetches are filtered (DECISIONS D-018). `npx playwright test --repeat-each=5`: 400 passed, 0 failed.
* MFA enrollment in Settings: QR rendered locally, backup codes, verify, show QR again, turn off (D-007, B-009).
* "No venue access" has Sign out. Partial settings publish message survives the post publish reload (D-019).
* Verification: `npm run lint`, `npm run typecheck`, `npm test` (vitest), `npm run build`, `npm run check:bundle`, `npm run check:bundle:e2e`, `npx playwright test --repeat-each=5`.

## Round 2, FEAT-004 (remaining DTO adapters and document screens)
* Contract re-vendored (identical to `bmz-backend/contracts/openapi.json` at the end of the feature), client regenerated.
* Wire mappers for every screen that had a hand typed schema (BLOCKERS B-006 resolved): see TRACEABILITY. Hand typed shapes that the DTOs replaced were removed (`downloadUrl`, `expectedUpi`, `expectedRazorpay`, report types the contract lacks, expense description, plan-level fields the backend stores as rules).
* New screens and panels for invoices, receipts, dues (customer and booking views), invoice settings, report runs and autopay (B-007 resolved).
* Open: B-011 (backend contract schemas forbid fields the services return), B-012 (not run against a live backend), B-009 (MFA endpoints).
* Verification: `cd frontend && npm run lint && npm run typecheck && npm test && npm run build && npx playwright test`.

