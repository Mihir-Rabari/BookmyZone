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
1. Implement B-004 (config wire mapper) first: it is the only drift fully knowable from the current contract and source. Start in `frontend/src/lib/api/wire/index.ts`, add `config` cases, then update `KNOWN_DRIFT` in `src/lib/api/contract.test.ts`.
2. When the backend implements planned endpoints, copy its `contracts/openapi.json` to `frontend/contracts/openapi.json`, run `npm run api:generate`, and replace hand-typed zod schemas module by module (planned DTOs in `src/lib/api/schemas.ts`).
3. Run `cd frontend && npm run lint && npm run typecheck && npm run test && npm run build && npm run check:bundle && npx playwright test`.
