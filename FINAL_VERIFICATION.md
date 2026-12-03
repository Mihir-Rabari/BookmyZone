# Final verification

**Status: NOT PRODUCTION READY. Backend feature work is complete for the agreed admin scope and all executable gates pass in this sandbox; the items under "Remaining gaps" are open.** No release claim is made.

Date of runs: 2026-12-03 (round 2 integration run). Environment: Node 22.23.4, PostgreSQL 17.12 (real server), Redis 7.2.5 (real server), pg_dump/pg_restore 17 (`PG_BIN_DIR=/projects/sandbox/.bmz-tools/pg17bin`), Linux x64. Every number below comes from commands that were run; full detail is in TEST_REPORT.md.

## Commands run (from `backend/`) and results
| Command | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run lint` | pass |
| `npm run build` | pass |
| `npm run test:unit` | 12 files, 148/148 |
| `npm run test:integration` | 16 files, 203/203 (after the review 2026-12-03-094329 fixes; was 200/200 in about 78 s), real PostgreSQL and Redis, includes S3-stub backup, SMTP capture and restore rehearsal |
| `npm run test:concurrency` | 4 files, 37/37; run 3 times in a row before the review round 2 fixes (3/3 green) and once after them (green); 37/37 once after the review 2026-12-03-094329 fixes |
| `npm run test:e2e` | 19/19 (after the review 2026-12-03-094329 fixes: 8 of 9 runs green; one run failed the `[S03][AU-02]` unauthenticated/cross-origin test once, not reproduced in the next 7 runs, 4 base runs green; cause not identified), compiled `dist/main.js` as a separate process; the OpenAPI probe asserts exactly 137 operations, all routed |
| `npm run smoke:dist` | `/health/ready` 200; 3 consecutive runs exit 0 with no unhandled error (see TEST_REPORT.md for the defect found) |
| `npm run openapi:generate` then `openapi:check` | contract current: 137 operations, 0 planned (501) |
| `npm run db:generate` | "No schema changes, nothing to migrate" (no drift; journal has 9 migrations, 0000 to 0008, applied in order from an empty database by integration/migrations.spec.ts) |
| `npm run lint:infra` | pass (structure only) |
| `npm audit --omit=dev` | 4 moderate (B-006), 0 high or critical |

Key measured concurrency results: 20 same-slot bookings gave 1 x 201 and 19 x 409 STATION_CONFLICT (184 ms over HTTP against the compiled build; 160 to 190 ms in the integration-level suite), with exactly one new payment row. Other scenarios (accessory stock, shifts, idempotency keys, webhooks, rewards, refunds, closing, check-in vs sweep) are tabulated in TEST_REPORT.md and none produced a 5xx.

## Round 3 baseline and FEAT-001 results (from `backend/`, PG_BIN_DIR set)
| Command | Base commit ead1bcc | After FEAT-001 |
|---|---|---|
| `npm ci`, `build`, `typecheck`, `lint` | pass | pass |
| `test:unit` | 148/148 | 148/148 |
| `test:integration` | 201/203 (two daily report tests, clock frozen at now + 26h skips a local day after about 22:00 IST) | 204/204 (16 files) |
| `test:concurrency` | 37/37 | 41/41 (6 files) |
| `test:e2e` | 19/19 | 19/19 (3 runs) |
| `openapi:check` | current | current |
`[S03][AU-02]`: not reproduced in 150 isolated repeats under CPU load; probable cause is a stale server on the fixed e2e port (fixed in `scripts/run-e2e.mjs`), unconfirmed. See IMPLEMENTATION_PROGRESS.md "Round 3, FEAT-001".

## Container and CI evidence (FEAT-003, round 2)
Commands run in the authoring sandbox (root, kernel 6.1, read-only /run /etc /var). Outputs abbreviated to the decisive line.

| Command | Result |
|---|---|
| `docker --version` / `podman --version` | `docker version 5.2.3` / `podman version 5.2.3` (docker is podman) |
| `docker info`, `podman info`, `docker compose version` | exit 125: `could not find a working conmon binary (configured options: [/usr/libexec/podman/conmon ...])` |
| `docker build -f backend/Dockerfile -t bmz-backend:test .`, `podman build ...` | exit 125, same conmon error |
| `podman --runtime /usr/local/bin/crun build ...`, `--runtime /usr/sbin/runc`, `--storage-driver vfs --isolation chroot` | exit 125, same conmon error (the runtime is not the missing piece) |
| `podman --conmon /bin/true info` | `mkdir /var/lib/containers: read-only file system` |
| `buildah`, `act`, `nerdctl`, `skopeo`, `docker-compose` | not installed |
| `find / -name 'conmon*'` | found `/inner_container/usr/local/lib/podman/conmon` (2.1.12), plus netavark, aardvark-dns |
| podman with `CONTAINERS_CONF` (helper dir, conmon path, cgroupfs, file events) | next error: `open /run/lock/netavark.lock: read-only file system` |
| same inside `unshare -m` with tmpfs on /run, /var/lib, /var/tmp, /var/cache and a writable copy of /etc | `podman info` works (crun 1.17, netavark 1.12.2); `podman pull node:22-alpine` works (registry reachable) |
| `podman build --isolation chroot --network host -f backend/Dockerfile -t bmz-backend:test .` (via `infra/sandbox-podman.sh`) | **Success**, `Successfully tagged localhost/bmz-backend:test`, 366 MB, about 3 min on a cold cache. First `podman run` failed on `/sys/fs/cgroup/cgroup.subtree_control` read-only; fixed with `cgroups=disabled` and host namespaces |
| `npm run smoke:container` (with-services + `scripts/smoke-container.mjs`, image run by podman) | PASS non-root user (uid 100); PASS pg_dump 17; PASS migrate inside image; PASS boot; PASS `/health/ready` 200 `{"status":"ok","checks":{"postgres":"up","redis":"not_configured"}}`; PASS backup via `dist/cli/backup.js` (193 513 byte dump, sha256 recorded); PASS restore rehearsal (64 tables, 0 mismatched, schema objects equal, extensions btree_gist and plpgsql) |
| `pip install podman-compose==1.6.0`; `podman-compose -f docker-compose.dev.yml config` | prints the expected two services and volume |
| `podman-compose up -d postgres redis` | postgres:17 and redis:7 pulled and started; `pg_isready -U bmz` = accepting connections; `redis-cli ping` = PONG |
| image connects to compose postgres on 127.0.0.1:5432 | `EHOSTUNREACH` (the sandbox blocks loopback to port 5432; a random-port Postgres works). The compose `api` profile therefore was not verified |
| `python3 -c yaml.safe_load` / `npm run lint:infra` | ci.yml, docker-compose.dev.yml, Dockerfile pass the local structural lint. `act` is not installed, so no workflow simulation was possible |

Reproduce: `infra/sandbox-podman.sh podman build --isolation chroot --network host -f backend/Dockerfile -t bmz-backend:test .`, then `cd backend && PG_BIN_DIR=... IMAGE=localhost/bmz-backend:test ../infra/sandbox-podman.sh sh -c 'CONTAINER_BIN="$PODMAN_CMD" node scripts/with-services.mjs node scripts/smoke-container.mjs'`.

## Requirements status (REQUIREMENTS_TRACEABILITY.md, every row walked)
Verified: 113 rows (including those marked Verified with a qualifier such as mock gateway or local SMTP capture). Partial: 20 rows (implemented and tested in part; each row states the gap). Blocked: 1 (A-25 notifications). Deferred: 2 (U01, U02, frontend workstream). No row is Planned. Round 2 moved A-31, A-13, A-15, A-17, A-23, A-24, M06 and O07 to Verified; O08 and A-27 stay Partial because S3 and KMS were exercised only against a stub.

## Remaining gaps (not hidden)
1. **CI never executed on a runner; Docker daemon unavailable** (B-001). The image was built and smoke-tested with podman through `infra/sandbox-podman.sh` (see "Container and CI evidence"). The compose `api` profile, Docker/BuildKit and the workflow as a whole were not run. `.github/workflows/ci.yml` was linted and its steps replayed on the host.
2. **No browser UI e2e** (B-007). API-level only.
3. **Razorpay HTTP adapter never run against Razorpay** (B-004, B-011). Production gateway use is refused for the mock; this build rejects live keys, so production has cash only until a credential policy is decided.
4. **AWS**: no RDS, ElastiCache, S3, KMS, TLS, alerting or push alerts (B-005, B-014). The S3/KMS adapter and the in-app daily backup are tested against a local S3 stub only; SMTP only against a local capture server (B-003). Restore rehearsal was measured on a tiny database only.
5. **Not implemented**: notifications (A-25); staff invitation email (B-008); a dedicated extra-play flow (B12); PDF invoices. Delivered in round 2 but externally unverified: password reset email (local SMTP capture only, B-003), autopay `chargeMandate` (mock gateway only, B-013), S3 backup with KMS (stub only, B-005).
6. **Not tested over HTTP**: accessory reward coverage, cross-station reward pricing (L04, L05), the exact-instant race between hold expiry and capture (P01), response-schema conformance against the OpenAPI document.
7. **Not measured**: load and latency targets, report performance on large venues, SAST, container and secret scans, coverage thresholds.
8. **Open business policies** in DECISIONS.md ("Open policy decisions", loyalty window anchoring, earliest-expiry-first, cancellation fee basis) are implemented as stated defaults awaiting owner approval.
9. Contract probe proves routing only.

## Sign-off checklist
- [ ] All acceptance IDs Verified or explicitly Deferred with reason: see counts above; 20 Partial rows remain with stated gaps. **Not complete.**
- [x] TEST_REPORT.md contains measured output for every suite that was run
- [ ] BLOCKERS.md items resolved or accepted by the owner: open, owner decision needed
- [ ] No unapproved policy default in code: open policy defaults exist (item 8)

## Round 3 FEAT-004 results (from `backend/`, PG_BIN_DIR set)
| Command | Result |
|---|---|
| `build`, `typecheck`, `lint` | pass |
| `test:unit` | 155/155 |
| `test:integration` | 227/227 (18 files, includes `response-contract.spec.ts`, 9 tests) |
| `test:concurrency` | 41/41 (6 files) |
| `test:e2e` | 20/20 |
| `openapi:check` | current (regenerated for migration 0012 fields and schema alignment) |
Not exercised: Razorpay, SMTP, S3/KMS, Docker and CI, as before.
