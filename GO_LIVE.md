# BookMyZone go-live guide

Read this first. It states what works, what was never checked against a real service, which decisions the owner approved, what is still open, how to run the system on a PC, and how to deploy it to AWS.

**Nothing has been deployed or provisioned.** No AWS resource, Razorpay live account, SMTP provider, S3 bucket or KMS key was created or contacted. Every statement below about those services is a statement about code that exists and was tested against local stand-ins.

Sources: `DECISIONS.md`, `BLOCKERS.md`, `TEST_REPORT.md` (section "Go-live pass"), `FINAL_VERIFICATION.md`, `backend/.env.example`, `backend/README.md`, `infra/README.md`, `backend/Dockerfile`, `frontend/Dockerfile`, `docs/backend/deployment.md`.

## 0. Launch blockers to settle before real customers pay online

1. **Live Razorpay keys are refused by the code.** `backend/src/config/validation.ts` rejects any `RAZORPAY_KEY_ID` that does not start with `rzp_test_` ("this build never moves real money"), and the Razorpay adapter repeats the check in its constructor. To take real online payments, the owner must decide to lift this guard (a small code change plus a test update) and then run the Razorpay test environment end to end first (BLOCKERS B-004, B-011). Until then, run with cash bookings only.
2. **`PAYMENT_PROVIDER=mock` in production** does not fail startup. It disables the gateway routes (503 `DEPENDENCY_UNAVAILABLE`) and cash still works. That is the safe launch mode if Razorpay is not ready.
3. **A reverse proxy is required** (BLOCKERS frontend B-013). Do not rely on Next rewrites to reach the backend in production. See section 6.
4. **GST treatment is unverified** and prices are tax-inclusive only. An accountant must review section 4 before invoices are given to customers.
5. **MFA is mandatory in production.** Every admin must enroll an authenticator app on first sign-in.

## 1. Implemented and verified

Verified means executed by tests against real PostgreSQL 17 and Redis 7.2.5 processes started by `backend/scripts/with-services.mjs` (not mocks of the database), or against the real browser UI.

Results of the go-live pass (`TEST_REPORT.md`, section "Go-live pass", has the full record):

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

What is covered:

- Auth: Better Auth email and password, no public sign-up, TOTP MFA with step-up for refunds, config changes, exports and password resets, sessions in PostgreSQL, rate limiting backed by Redis with in-process fallback.
- Roles: `org_admin` and `venue_admin` only (U-12). Out-of-scope venues answer 404.
- Bookings: catalog, schedules, tariffs, policies (versioned), quotes, holds, allocation guarded by a PostgreSQL exclusion constraint, check-in, show-up expiry, completion, no-show, cancellation previews, shifts, idempotency keys, optimistic versions.
- Memberships, included minutes, loyalty rewards and the append-only benefit ledger, autopay consent and renewal job (with the mock gateway).
- Payments: cash, mock gateway, signed webhook handling, refunds with step-up and reason, payment intents for gateway calls, reconciliation job, daily closing, expenses.
- Invoices, receipts, credit notes with gap-free numbering per venue, series and year; dues and part-payment collection.
- Reports and exports (CSV and XLSX), background job queue in PostgreSQL, in-app daily backup job, backup and restore rehearsal (pg_dump 17).
- Temporary admin passwords expire (default 24 h, `TEMP_PASSWORD_TTL_HOURS`) and force a password change on first sign-in, with a `/change-password` screen.
- Admin frontend (Next.js) against the real backend, in both themes, in a Playwright "fullstack" project (see `frontend/docs/fullstack-evidence.md`).
- E2E and smoke scripts now pick free TCP ports at runtime. The old fixed port 38212 sat in the Linux ephemeral range (32768 to 60999) and could collide with an outgoing connection or with the PostgreSQL and Redis ports; this is the probable true cause of the earlier `[S03][AU-02]` flake.

## 2. Implemented but externally unverified

None of these was run against the real service. Treat each as untested until you do.

| Area | What exists | What was used instead | Before relying on it |
|---|---|---|---|
| Razorpay | Test-mode-only adapter, HMAC webhook, payment intents, reconciliation, refunds, mandate charge | Deterministic in-process mock; locally signed webhook bodies | Exercise the Razorpay test environment with real callbacks; then decide on lifting the `rzp_test_` guard (section 0) |
| SMTP and password reset by email | Mail port, SMTP adapter, report mails | Local SMTP capture server | Off by default. Admin-initiated reset is the default (U-13). Set `SMTP_URL`, `MAIL_FROM`, `PASSWORD_RESET_ENABLED` only after verifying a provider; `MAIL_PROVIDER_VERIFIED` is your attestation |
| S3 and KMS | S3 `ObjectStorage` adapter for backups and exports, KMS key required in production when a bucket is set | In-process S3-compatible stub | Run one backup and one restore rehearsal against the real bucket |
| Docker on a real runner | `backend/Dockerfile`, `frontend/Dockerfile`, `docker-compose.dev.yml`, CI workflows | `infra/sandbox-podman.sh` (podman in a private mount namespace) in the sandbox; no Docker daemon was usable (BLOCKERS B-001, frontend B-014). The frontend image was never built on `node:22-alpine` | Run `docker build` for both images on a normal Docker host or CI runner |
| CI | `.github/workflows/*.yml` | Not executed on GitHub in this sandbox | See the CI note below |
| AWS | Design in `docs/backend/deployment.md` | Nothing provisioned: no EC2, RDS, ElastiCache, S3, KMS, ECR, CloudWatch | Section 6 |
| `npm audit` | | 4 moderate advisories from `esbuild <= 0.24.2` via `drizzle-kit`, dev server only (BLOCKERS B-006) | Accepted; re-check on dependency bumps |

CI note: the fullstack job in `.github/workflows/frontend.yml` still checks out a separate backend repository through the repository variable `BMZ_BACKEND_REPO`. The backend now lives in this same repository (`backend/`), so set `BMZ_BACKEND_REPO` to this repository's `owner/name`, or change the job to use the local `backend/` directory.

## 3. Owner decisions (approved)

Source of truth: `DECISIONS.md`, "Round 3 owner decisions". Section numbers below match it.

| ID | Decision | Status in code |
|---|---|---|
| U-1 | Price the exact configured tariff line for the reserved duration. No rounding, no prorating. A duration without a line fails with `PRICE_MISSING`. | Implemented, tested |
| U-2 | Cancellation deadline is configurable; fee basis is the captured amount; default fee is zero (`mode: none`). | Implemented, tested |
| U-3 | Autopay needs explicit consent. No automatic retry after a failure. The membership expires at term end and an attention case opens. A renewal price increase needs fresh consent. | Backend implemented; charging unverified against a real gateway. The UI cannot pre-warn (see gaps) |
| U-4 | No hold limit for admin holds. | Implemented, regression test |
| U-5 | Included minutes reserve at booking, consume on completion, release on cancel, forfeit on confirmed no-show. | Implemented, tested |
| U-6 | The first eligible credit anchors the loyalty window; the earliest-expiring credit is redeemed first. | Implemented (fixed behaviour, not a setting) |
| U-7 | Rewards apply proportionally on eligible lines after membership benefits, subject to premium access restrictions. | Implemented, tested |
| U-8 | Immutable invoice, receipt and credit note numbers; per-venue financial-year series; Indian GST configuration (GSTIN, place of supply, HSN/SAC, rate set by the venue). No invented rates. | Implemented; inclusive pricing only (see below) |
| U-9 | Dues come from invoices, credit notes, captured payments and processed refunds; outstanding balances are tracked; part payment is supported; `POST /customers/{id}/dues/collect` pays the oldest dues first. | Implemented, tested |
| U-10 | Daily reports in the app; backup retention 30 days, configurable. | Implemented. Retention is the environment variable `BACKUP_RETENTION_DAYS` (1 to 3650) only |
| U-11 | Refund override only for authorized admins, with MFA step-up, a reason and an audit trail. | Implemented, tested |
| U-12 | Admin-only product. The staff role, accounts and endpoints are removed; org and venue scoped admins remain. | Migration 0010; the `staff` enum value stays so history is readable |
| U-13 | Admin-initiated password reset by default; email self-service only when a provider is configured and verified. | Implemented; email path unverified |
| U-14 | Player-count tariff lines; no hourly surcharge. | Implemented, tested |
| Grace | Default show-up grace is **10 minutes**, configurable down to 0. | `DEFAULT_GRACE_MINUTES = 10`. Published policy versions keep their stored value |
| Temp password | A reset sets a random 20 character temporary password, shown once. It expires after `TEMP_PASSWORD_TTL_HOURS` (default 24). The admin must change it at first sign-in. Sessions are revoked on reset and on change. | Implemented (migration 0014, codes `PASSWORD_CHANGE_REQUIRED`, `TEMP_PASSWORD_EXPIRED`) |
| GST | Prices are **tax-inclusive only**. The backend rejects `taxInclusive: false` with 400 `exclusive_unsupported`. No default rate; tax prints only when the venue sets a rate. | **Flag for the accountant**, section 4 |

## 4. Accountant checklist (U-8)

The code prints configuration. It does not decide tax treatment. Nothing here is verified.

1. GST rate per supply (station time, memberships, add-ons). No rate ships; `taxRateBps` is null until set.
2. Confirm tax-inclusive pricing is correct for this business. If exclusive pricing is needed, quotes, payments and dues need a tax line; that is not built.
3. HSN/SAC code per supply (booking time versus membership). Only the digit format (4 to 8 digits) is checked.
4. GSTIN. Only the format is checked, not the check character or registration status.
5. Place of supply and the CGST/SGST versus IGST split. Only a two digit state code prints; no split is computed.
6. Invoice content and numbering rules. Numbers look like `INV-2026-27-000001` (18 characters). Confirm the format fits the statutory 16 character limit; if not, the format must change before the first invoice. Set `yearStartMonth` to 4 for an April to March year before issuing any document (it cannot change afterwards).
7. Credit note treatment for partial refunds, refunds of cash payments and refunds that cross a financial year.
8. Treatment of membership prepayments, loyalty rewards, included minutes and invoice discounts.
9. Retention periods for tax documents and audit records.
10. TDS/TCS and e-invoicing (IRN, QR) thresholds. Not implemented.

## 5. Known gaps

- **Backup retention** is the server variable `BACKUP_RETENTION_DAYS`. The Settings screen value is not sent to the backend.
- **Renewal price** is not on the membership DTO, so the UI cannot warn about a price increase before the renewal is skipped. The backend still skips a renewal above the consented price and opens an attention case.
- **Consumed and forfeited included minutes** appear merged as "used" in the DTO and UI.
- **Refund override, cancellation fee and tax settings** have no fullstack browser tests (real backend driven through the UI). Backend integration tests cover them; the UI paths are covered only by mock-backed frontend tests.
- **Invoice numbering copy** (`INV-2026-27-000001`) needs confirmation (section 4, item 6).
- **Temporary password gaps:** guessing a pending temporary password is limited to 10 attempts per account per 15 minutes (on top of 5 per minute per IP); the expiry is not shown to the target user before sign-in; the Settings reset panel needs the raw user id because there is no admin list endpoint.
- **No email or SMS notifications.** Dead-lettered jobs do not open an attention case (visible at `GET /jobs/status`). No session overrun alert job (BLOCKERS B-014).
- **Expenses** cannot be reversed from the UI (no endpoint).
- **Single EC2 is a single point of failure.** No high availability claim; RPO and RTO are not measured.
- **Bootstrap only:** there is no demo-data seed script. The first organization, venue and admin come from `bootstrap:admin`. Further admins use the same script, or the grant flow for existing accounts.
- Full lists: `BLOCKERS.md` (both sections).

## 6. Run it on your PC

### Prerequisites

- Node.js 22 (the backend needs `>=22.12`) and npm.
- Docker (or podman) with Compose, for PostgreSQL 17 and Redis 7.
- `openssl` to make a secret.
- For backup scripts only: `pg_dump` and `pg_restore` 17 on PATH or `PG_BIN_DIR`.

### 1. Start PostgreSQL and Redis

```bash
docker compose -f docker-compose.dev.yml up -d postgres redis
```

This gives `postgres://bmz:bmz@localhost:5432/bmz` and `redis://localhost:6379`. If you run them some other way, change the URLs below.

### 2. Backend

```bash
cd backend
npm ci
cp .env.example .env
```

Edit `.env`:

- `BETTER_AUTH_SECRET`: at least 32 random characters, for example `openssl rand -base64 48`.
- Keep the defaults for the rest: `NODE_ENV=development`, `PORT=3001`, `APP_ORIGIN=http://localhost:3000`, `API_BASE_URL=http://localhost:3001`, `BETTER_AUTH_URL=http://localhost:3001`, `TRUSTED_ORIGINS=http://localhost:3000`, `DATABASE_URL`, `REDIS_URL`, `PAYMENT_PROVIDER=mock`.
- Optional: `REQUIRE_ADMIN_MFA=true` to practice the production MFA flow locally.

Migrate and create the first admin (the password is yours, at least 12 characters, and is not logged):

```bash
npm run db:migrate
BOOTSTRAP_ORG_NAME="My Org" BOOTSTRAP_VENUE_NAME="My Venue" BOOTSTRAP_TIMEZONE=Asia/Kolkata \
BOOTSTRAP_ADMIN_EMAIL=you@example.com BOOTSTRAP_ADMIN_NAME="Your Name" \
BOOTSTRAP_ADMIN_PASSWORD='choose-a-long-password' npm run bootstrap:admin
```

The command prints `{orgId, venueId, userId}`. Keep them. Then:

```bash
npm run start:dev
```

Check `http://localhost:3001/health/ready`.

### 3. Frontend

```bash
cd frontend
npm ci
cp .env.example .env.local
```

Set in `.env.local`: `BMZ_BACKEND_URL=http://localhost:3001` and leave `NEXT_PUBLIC_API_MODE` empty. Then `npm run dev` and open `http://localhost:3000`.

`BMZ_BACKEND_URL` makes `next dev` proxy `/api/*` to the backend. This proxy can occasionally fail with a 500 on the first request after a quiet moment (BLOCKERS frontend B-013). Reload and retry; production uses a real reverse proxy instead.

To explore the UI with no backend at all: `NEXT_PUBLIC_API_MODE=mock npm run dev`, sign in with `admin@bookmyzone.test` / `demo-password`, MFA code `123456`.

### 4. Enroll MFA (when MFA is required)

MFA is required when `NODE_ENV=production` or `REQUIRE_ADMIN_MFA=true`. Until enrolled, every admin route answers `401 MFA_REQUIRED`. Sign in at `http://localhost:3000`, follow the enrollment prompt (Settings shows "Authenticator app is on" afterwards), scan the QR code with an authenticator app, enter the code, and save the backup codes. API route for reference: `POST /api/auth/two-factor/enable`, then `POST /api/auth/two-factor/verify-totp`.

### 5. Daily commands

| Where | Command |
|---|---|
| `backend/` | `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run test:integration`, `npm run test:concurrency`, `npm run build`, `npm run smoke:dist`, `npm run test:e2e`, `npm run openapi:check` |
| `frontend/` | `npm run lint`, `npm run typecheck`, `npm test`, `npm run build:e2e` then `npm run test:e2e` (mock browser project) |

Integration, concurrency, smoke and e2e commands start their own PostgreSQL (embedded-postgres npm binaries) and need a `redis-server` binary (on PATH, `REDIS_SERVER_BIN`, or `backend/scripts/build-redis.sh`) and, for backup tests, `PG_BIN_DIR` (`REQUIRE_PG_TOOLS=1` makes missing tools a failure). They do not use the Compose services.

## 7. Production deployment checklist and runbook (AWS)

Target from `docs/backend/deployment.md`: AWS Mumbai (`ap-south-1`), one EC2 host running a reverse proxy, the Next.js container and the NestJS container; private RDS PostgreSQL; managed Redis (ElastiCache); private S3 bucket for backups and exports; ECR for images; CloudWatch for logs and alarms; DNS and TLS.

**None of this exists yet.** Steps marked **[owner AWS]** need the owner's AWS account. Steps marked **[Razorpay live]** need Razorpay live keys and the code decision in section 0.

### A. Before touching AWS

1. Merge to `main`, confirm CI is green on a real runner (set `BMZ_BACKEND_REPO`, section 2).
2. Build both images on a Docker host: `docker build -f backend/Dockerfile -t bmz-backend .` (the backend Dockerfile copies `backend/...` paths, so the build context is the repository root) and `docker build -t bmz-admin-frontend frontend`. This has never been done on Docker.
3. Accountant sign-off on section 4.
4. Decide payments: cash only with `PAYMENT_PROVIDER=mock`, or Razorpay after section 0 item 1.

### B. Infrastructure [owner AWS]

1. VPC with private subnets for RDS and ElastiCache; security groups that allow only the EC2 host to reach them.
2. RDS PostgreSQL 17, private, encrypted, automated backups on, deletion protection on.
3. ElastiCache Redis 7 (private). Production requires `REDIS_URL`.
4. S3 bucket for backups and exports (private, block public access, versioning). KMS key for it. Production requires `S3_SSE_KMS_KEY_ID` when a bucket is set.
5. ECR repositories for the two images.
6. EC2 host with an IAM role scoped to that bucket, the KMS key, ECR pull and CloudWatch logs. Prefer the role over static keys.
7. DNS name and a TLS certificate. Public traffic enters only through the reverse proxy on 443.
8. CloudWatch log groups and alarms: API 5xx rate, health check failure, failed or stale backup (`BACKUP_STALE_AFTER_HOURS`), dead jobs, RDS CPU and storage.

### C. Reverse proxy (requirement B-013)

The browser calls `/api/v1/*` and `/api/auth/*` on its own origin. The proxy must send `/api/*` and `/health/*` to the backend (port 3001), the Razorpay webhook path `/api/v1/webhooks/razorpay` to the backend, and everything else to the Next.js container. Use a proxy that opens one upstream connection per request and terminates TLS (nginx or Caddy; no config for it ships in `infra/`, so write and test it). The backend sets `trust proxy` to 1 in production, so exactly one proxy hop is expected: the proxy must set `X-Forwarded-For`. No CORS is enabled by design; same origin is the only supported topology.

### D. Secrets and environment

Inject at run time (SSM Parameter Store or Secrets Manager), never bake into images or commit. Required or important in production:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` (forces MFA, secure cookies, https checks) |
| `APP_ORIGIN`, `API_BASE_URL`, `BETTER_AUTH_URL` | `https://<your domain>` (must be https) |
| `TRUSTED_ORIGINS` | the same origin; no wildcards |
| `BETTER_AUTH_SECRET` | 32+ random characters, generated once and stored safely. Changing it later invalidates sessions |
| `DATABASE_URL` | RDS connection string |
| `REDIS_URL` | ElastiCache URL (required) |
| `AUTH_RATE_LIMIT_ENABLED` | `true` (cannot be disabled in production) |
| `PAYMENT_PROVIDER` | `mock` (cash only) or `razorpay` (**[Razorpay live]**: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) |
| `BACKUP_S3_BUCKET`, `EXPORT_S3_BUCKET`, `S3_REGION`, `S3_SSE_KMS_KEY_ID` | bucket names, `ap-south-1`, KMS key id. Optional `S3_ENDPOINT` (https only), `S3_FORCE_PATH_STYLE`, `S3_ACCESS_KEY_ID` with `S3_SECRET_ACCESS_KEY` (set together) |
| `BACKUP_RETENTION_DAYS` | `30` default, 1 to 3650 |
| `BACKUP_JOB_ENABLED`, `BACKUP_STALE_AFTER_HOURS` | in-app daily backup job and its staleness alarm |
| `TEMP_PASSWORD_TTL_HOURS` | `24` default |
| `JOBS_ENABLED` | `true` on exactly the processes meant to run the worker |
| `EXPORT_DIR`, `BACKUP_DIR` | `/data/exports`, `/data/backups` are set in the image; mount durable storage if exports stay local |
| `LOG_LEVEL` | `info` |
| `SMTP_URL`, `MAIL_FROM`, `PASSWORD_RESET_ENABLED`, `MAIL_PROVIDER_VERIFIED` | leave unset unless a provider is verified |

**`backend/.env.example` and `frontend/.env.example` are the complete reference** for every variable, grouped by section, with a comment on each. Go-live values: `RAZORPAY_ENABLED=false`, `AUTOPAY_ENABLED=false`, `MEMBERSHIP_EXPIRY_REMINDER_DAYS=0`, `TEMP_PASSWORD_TTL_HOURS=24`, `BACKUP_RETENTION_DAYS=30`, `PASSWORD_RESET_ENABLED=false`, `MAIL_PROVIDER_VERIFIED=false`. Authoritative validation: `backend/src/config/validation.ts`. The app refuses to start on an invalid combination, which is a useful first check.

### E. Deploy

1. Tag the image with the commit and push to ECR; record the digest.
2. Take a manual RDS snapshot.
3. Run migrations as a one-off container from the same image before starting the new version: `node scripts/migrate-dist.cjs` (shipped in the image; migrations take a PostgreSQL advisory lock). Migrations are additive only after release; destructive changes need a separate recovery plan.
4. Start the backend and frontend containers; wait for `GET /health/ready`.
5. Create the first production admin. The production image does not contain the bootstrap script's TypeScript runner, so run it from a trusted machine: clone the repository, `cd backend && npm ci`, set `DATABASE_URL` (through an SSH or SSM tunnel to RDS), `BETTER_AUTH_SECRET`, `REDIS_URL` and the production `APP_ORIGIN`, `API_BASE_URL`, `BETTER_AUTH_URL`, then run `npm run bootstrap:admin` with the `BOOTSTRAP_*` variables from section 6. This path was not exercised against RDS. Choose a strong password, sign in, enroll MFA immediately and store the backup codes offline.
6. In the app: set venue timezone, schedule, tariffs, policies (grace is 10 minutes by default), invoice settings (set `yearStartMonth` to 4 before the first invoice, after accountant sign-off).
7. Smoke test: sign in with MFA, create a cash booking, check in, complete, view the invoice, run a refund with step-up, close the day.
8. **[Razorpay live]** Only after section 0 item 1: configure the webhook in the Razorpay dashboard to `https://<domain>/api/v1/webhooks/razorpay` with the same secret as `RAZORPAY_WEBHOOK_SECRET`; place one small real payment and refund before opening to customers.

### F. Rollback

- App: redeploy the previous image digest. Migrations are additive, so the previous version runs against the newer schema.
- Data: restore from the RDS snapshot taken in step E2 only for a bad migration or data corruption, accepting data loss since the snapshot. Never roll back by dropping columns.
- Payments in flight: after any rollback, run the reconciliation job (it runs every 5 minutes) and check attention cases of kind `payment_mismatch`.

### G. Backups and restore

- In-app job `backup_daily` writes one backup per UTC day to S3 (or `BACKUP_DIR`) with a manifest (row counts, SHA-256) and a `backup_runs` row; retention follows `BACKUP_RETENTION_DAYS`. A failure retries with backoff.
- Rehearse monthly and before launch: `node dist/cli/backup.js rehearse` (same environment as the API). It checks the checksum, restores into a scratch database, compares row and schema counts with the manifest and drops the scratch database; exit code 1 on any mismatch.
- Manual backup: `node dist/cli/backup.js run`.
- Needs `pg_dump` and `pg_restore` 17; the image installs `postgresql17-client`.
- Real restore: create a new RDS instance or database, `pg_restore` the verified dump, point `DATABASE_URL` at it, start the app. Measure and write down your RPO and RTO; none is measured today.

### H. Release checklist

- [ ] CI green on a real runner for backend and frontend, including the fullstack job
- [ ] Both Docker images built and started once
- [ ] TLS verified; only 443 is public; RDS and Redis are not reachable from the internet
- [ ] MFA enrolled for every admin; temp-password reset tested
- [ ] One backup and one restore rehearsal against real S3 and KMS
- [ ] CloudWatch alarms fire on a forced failure
- [ ] Accountant sign-off on invoices
- [ ] Payment mode decided and tested (section 0)
- [ ] Rollback rehearsed with the previous image digest

### I. UPI-only operating steps (task fast-ops-upi)

1. Leave `RAZORPAY_ENABLED` unset or `false` (default false). Razorpay payment methods are rejected with 422 `PAYMENT_METHOD_DISABLED` and hidden from the app; the code and existing orders stay. Set `PAYMENT_PROVIDER=mock` unless section 0 item 1 is settled.
2. Apply migration `0015_upi_manual_confirmation` (adds `payments.utr`, `payments.note`, a unique index on `(venue_id, utr)` and the attention kind `payment_confirmation`). It is additive, so section F rollback rules still hold.
3. A UPI booking is created `pending_payment` and opens an Attention Needed case. The customer pays to the venue UPI ID at the desk or later.
4. Confirm payment procedure: open Attention Needed, the booking, or the bookings list row action and choose Confirm payment. Enter the UTR from the bank or UPI app (mandatory, 6 to 30 letters or digits, stored upper case) and an optional note. The permission is `payment:record`. A UTR already used in the venue is refused ("UTR already used", 409 `DUPLICATE_UTR`). Never type a UTR you have not seen in the bank statement or UPI app. Confirming records the payment, issues the invoice and receipt and resolves the case.
5. Hold behaviour: an unconfirmed UPI booking holds its station until the booked start, and never less than the normal hold window after creation (`min` of nothing shorter than `now + holdMinutes`). It is not confirmed automatically. Staff must confirm, cancel or release it, or it expires at the hold end. The hold is not 24 hours; see DECISIONS ADR-017. A UTR entered after the hold expired is handled by section J step 7.
6. Issue #4 fix: ending a session early now releases the station (and accessory) allocation at once, so the live floor and booking dropdowns show the station as free. Migration is not needed for this.

### J. Pricing, late UPI, membership UPI and reminders (task sim-pricing-round)

Environment flags:

| Flag | Default | Meaning |
|---|---|---|
| `RAZORPAY_ENABLED` | `false` | Leave off for UPI-only operation. |
| `AUTOPAY_ENABLED` | `false` | Leave off. Renewals and consent are refused. |
| `MEMBERSHIP_EXPIRY_REMINDER_DAYS` | `0` | 0 raises a reminder on the day a membership ends. Set 3 to be warned 3 days earlier. |

Steps:

1. Deploy with migrations `0016_bundles_pricing_loyalty_pools` and `0017` applied. Both are additive. They are hand-written with no drizzle snapshot, so apply them with the normal migrator and check a copy of the database first.
2. Open the Pricing page. Set per-station prices (hourly and 30-minute per player count). Leave a 30-minute price blank for any station, bundle, game or accessory where a half hour must not be sold. A 90-minute booking is then priced as 1 hour plus the 30-minute price; if any item has no 30-minute price, 30 and 90 minute bookings are refused.
3. Create bundles (two or more stations, player count, prices, allow accessory). Booking a bundle blocks all its stations.
4. Set each accessory and game to `addon` (price is added) or `own` (price replaces the base). Own game beats own accessory beats station price.
5. Set max accessories per booking in Settings (default 1).
6. Create loyalty pools, assign games to a pool, and exclude station types or accessories that should not earn. Free hours can only be used in the same pool.
7. Late UPI payment (default behaviour, the owner can override it): a customer pays by UPI but you enter the UTR only after the hold expired. The hold lasts until the booked start, or the normal hold window if that is later. Use Confirm payment with the UTR as usual.
   - If the station is still free for that time, the booking is confirmed normally (`outcome: confirmed`).
   - If another booking has taken the station, or the booking used loyalty or included minutes that were already released, the UPI payment and UTR are still recorded, the booking stays released, and an Attention Needed case opens: "Payment received for released booking, rebook or refund" (`outcome: recorded_released`). Rebook the customer or refund them, then resolve the case.
   - A UTR can be used only once per venue across bookings and memberships (409 `DUPLICATE_UTR`).
8. UPI memberships: sell the membership with UPI. It stays pending and unusable and shows in Attention. Confirm it with the UTR (mandatory) and optional notes. A UTR already used on any booking or membership in the venue is refused.
9. Renewals are off. Do not set `AUTOPAY_ENABLED`. Staff renew by selling a new term. Use the "Expiring today" filter on Memberships and the Attention reminders to call customers.
10. Browser testing of these screens is done by the owner. It was not run this round.
