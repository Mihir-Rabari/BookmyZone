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

## Round 2, FEAT-003 (real backend verification, Docker and CI files)
Results of the final runs on this branch (all executed, output counts copied from the runs):
* `npm run lint`: 0 errors (ESLint plus `check-no-hex: ok`). `npm run typecheck`: no errors.
* `npx vitest run`: 43 files, 315 tests passed.
* `npm run build` then `npm run check:bundle`: ok. `npm run build:e2e` then `npm run check:bundle:e2e`: e2e build contains the mock adapter, as expected.
* `npx playwright test --project=chromium` (mock adapter, production build): 82 passed.
* `npx playwright test --project=fullstack` (real backend, both themes): 52 passed, three consecutive runs (4.4, 4.4 and 4.6 minutes), 0 failed, 0 unexpected console errors or failed requests. 51 recorded tests (evidence file) plus the evidence writer. `npm run check:bundle:fullstack`: ok. Screenshots: 112 files in `frontend/docs/fullstack-screenshots` (every route and each workflow, `-light` and `-dark`). Evidence: `frontend/docs/fullstack-evidence.md` (backend HEAD `ead1bcc078d7`, clean tree, backend and frontend contracts both sha256 `e019f31be1c7`).
* Dockerfile: NOT built (no usable container daemon). Replayed by hand on the host in a copy that honours `.dockerignore`: `npm ci` (0 vulnerabilities), `BMZ_STANDALONE=1 npm run build`, `npm run check:bundle` ok, copied `.next/standalone` and `.next/static`, ran `node server.js` as uid 1000 on a glibc host with host Node (not alpine, so native SWC and libc on `node:22-alpine` are unverified): `/login` 200, the image HEALTHCHECK command exits 0, no mock marker in the runtime files. CI workflow: NOT run; parsed with js-yaml only (`jobs: checks, e2e, image, fullstack`).
* What changed in the product: nine fixes found by the real run (D-023), a Venue selector, a walk-in option, the `/mfa/setup` page. What did not: no backend file was edited (the backend is run from a copy, data in `/projects/sandbox/.bmz-fullstack`, outside both repositories).
* Open: B-012 (paths not reachable from the UI), B-013 (Next rewrites fail with ECONNRESET, use a reverse proxy), B-014 (Docker and CI never ran), B-015 (UI gaps: no staff screen, no part payment).
* How to rerun: `cd frontend && npx playwright test --project=fullstack` (needs `bmz-backend/backend/node_modules`, Redis at `REDIS_SERVER_BIN` or `/projects/sandbox/.bmz-tools/redis-7.2.5/src/redis-server`, Chromium). Partial runs overwrite the evidence file with what they ran.


## Review fixes after round 2 (DECISIONS D-025)
* Run on this change: `npm run lint` ok, `npm run typecheck` ok, `npm test` 319 passed (44 files), `npm run build` ok, `npx playwright test --project=chromium` 86 passed, `npx playwright test --project=fullstack` 52 passed in 3.9 minutes (51 recorded tests plus the evidence writer; the evidence file and screenshots were regenerated by that run). `npx playwright test --list` no longer lists fullstack specs.
* Not run: `docker build`, the CI workflow, anything on `node:22-alpine`. A mutation check of the failed-navigation clear in `trackNavigation` made `diagnostics.spec.ts` fail as intended.

## Round 3, FEAT-004 and FEAT-005 (reconciliation, real-backend flows, final run)
Run on this branch (all executed, counts copied from the logs in `.logs/r3-*.log`, no retries):
* `npm run lint` ok, `npm run typecheck` ok, `npx vitest run` 54 files, 380 tests passed, `npm run build` ok, `npm run check:bundle` ok.
* `npx playwright test --project=chromium --retries=0`: 90 passed (2.9 min).
* `npx playwright test --project=fullstack --retries=0`: 69 passed (11.2 min), 68 recorded tests, 0 unexpected console errors or failed requests, 132 screenshots. Evidence: `frontend/docs/fullstack-evidence.md` (backend HEAD b75426c0d13d, contract sha256 c74f63c3a4db both sides).
* Fullstack flows added in `75-flows.spec.ts`: attention resolution as no-show, adjust arrival, UPI and Razorpay via the mock gateway, accessory and part payment with dues, calendar drag, loyalty earn and redeem.
* NOT run: `docker build`, CI workflow, Razorpay, SMTP, S3, KMS.

### Continuation checkpoint
1. Everything for FEAT-004 and FEAT-005 is committed; push is left to the orchestrator.
2. Open: backend `backupRetentionDays` API field (env only), membership `renewalPrice` DTO field, split of consumed and forfeited minutes, owner or accountant sign off of GST settings (DECISIONS D-029), Docker and CI never run (B-014, B-016).

## Round 3 review fixes (DECISIONS D-030)
Run on this branch, logs in `.logs/r3fix-*.log`, no retries: `npm run lint` ok (0 errors, 1 pre-existing unused-variable warning at 802:11), `npm run typecheck` ok, `npx vitest run` 54 files, 381 tests passed, `npx playwright test --project=chromium --retries=0` 90 passed (2.6 min), `npx playwright test --project=fullstack --retries=0` 69 passed (11.4 min). `npm run build` and `check:bundle` were not re-run for this change.
* Changed: password reset page states that email delivery is unverified; wire test that an absent show-up policy yields 10 in the form; showcase help copy; DECISIONS D-026 to D-028 marked superseded; BLOCKERS, TRACEABILITY updated.
* Screenshots regenerated by the run were not committed (byte-level rendering noise only); only `fullstack-evidence.md` was.
* Still open (backend gaps): U-10 retention field, U-3 `renewalPrice`, U-5 consumed vs forfeited split. UNVERIFIED against the real backend: refund `override` flag, cancellation round trip, price-increase block. Docker, CI, Razorpay, SMTP, S3, KMS not run.
