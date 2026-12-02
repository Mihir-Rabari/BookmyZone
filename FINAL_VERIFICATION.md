# Final verification

**Status: NOT PRODUCTION READY. Backend feature work is complete for the agreed admin scope and all executable gates pass in this sandbox; the items under "Remaining gaps" are open.** No release claim is made.

Date of runs: 2026-12-02. Environment: Node 22.23.4, PostgreSQL 17.12 (real server), Redis 7.2.5 (real server), pg_dump/pg_restore 17.5 (built from source), Linux x64. Every number below comes from commands that were run; full detail and timings are in TEST_REPORT.md.

## Commands run (from `backend/`) and results
| Command | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run lint` | pass |
| `npm run build` | pass |
| `npm run test:unit` | 79/79 |
| `npm run test:integration` (PG_BIN_DIR set, REQUIRE_PG_TOOLS=1) | 133/133 in 38.5 s, real PostgreSQL and Redis, includes backup and restore rehearsal |
| `npm run test:concurrency` | 32/32 in 16.2 s (each scenario with Redis up and unreachable) |
| `npm run test:e2e` | 19/19, compiled `dist/main.js` as a separate process, MFA required, job scheduler on |
| `npm run smoke:dist` | `/health/ready` 200 |
| `npm run openapi:check` | contract current: 122 operations; the e2e probe found all 122 routed in the running app |
| `npm run lint:infra` | pass (structure only) |
| `npm audit --omit=dev` | 4 moderate (B-006), 0 high or critical |

Key measured concurrency results: 20 same-slot bookings gave 1 x 201 and 19 x 409 STATION_CONFLICT (184 ms over HTTP against the compiled build; 160 to 190 ms in the integration-level suite), with exactly one new payment row. Other scenarios (accessory stock, shifts, idempotency keys, webhooks, rewards, refunds, closing, check-in vs sweep) are tabulated in TEST_REPORT.md and none produced a 5xx.

## Requirements status (REQUIREMENTS_TRACEABILITY.md, every row walked)
Verified: 105 rows. Partial: 27 rows (implemented and tested in part; each row states the gap). Blocked: 2 (A-25 notifications, A-31 password reset; B-003). Deferred: 2 (U01, U02, frontend workstream). No row is Planned.

## Remaining gaps (not hidden)
1. **Docker, compose and CI never executed** (B-001, podman without conmon). The Dockerfile, compose file and workflow were only linted structurally and their steps replayed on the host. `.github/workflows/ci.yml` now contains `npm run test:e2e` and has never run.
2. **No browser UI e2e** (B-007). API-level only.
3. **Razorpay HTTP adapter never run against Razorpay** (B-004, B-011). Production gateway use is refused for the mock; this build rejects live keys, so production has cash only until a credential policy is decided.
4. **AWS**: no RDS, ElastiCache, S3, KMS, TLS, alerting, scheduled daily backup or push alerts (B-005, B-014). Restore rehearsal was measured on a tiny database only.
5. **Not implemented**: invoices, receipts, dues (B-012); autopay (B-013); notifications (A-25); email invitations and password reset (B-003, B-008); persisted daily report revisions (O07); membership `included` effects (B-010); a dedicated extra-play flow (B12).
6. **Not tested over HTTP**: accessory reward coverage, cross-station reward pricing (L04, L05), the exact-instant race between hold expiry and capture (P01), step-up on `export:create` and `staff:manage` (now covered over HTTP for `config:write`, `export:create` and `staff:manage` as well as refunds), response-schema conformance against the OpenAPI document.
7. **Not measured**: load and latency targets, report performance on large venues, SAST, container and secret scans, coverage thresholds.
8. **Open business policies** in DECISIONS.md ("Open policy decisions", loyalty window anchoring, earliest-expiry-first, cancellation fee basis) are implemented as stated defaults awaiting owner approval.
9. Contract probe proves routing only.

## Sign-off checklist
- [ ] All acceptance IDs Verified or explicitly Deferred with reason: see counts above; 27 Partial rows remain with stated gaps. **Not complete.**
- [x] TEST_REPORT.md contains measured output for every suite that was run
- [ ] BLOCKERS.md items resolved or accepted by the owner: open, owner decision needed
- [ ] No unapproved policy default in code: open policy defaults exist (item 8)
