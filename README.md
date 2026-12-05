# BookmyZone

Admin-only gaming venue management. Monorepo with two apps sharing one API contract.

> **Going live? Read [GO_LIVE.md](GO_LIVE.md) first.** It covers what is verified and what is not, the approved owner decisions, the accountant checklist, known gaps, a local-run guide for your PC and the AWS deployment runbook. Nothing has been deployed yet.

| Path | What |
|---|---|
| `backend/` | NestJS modular monolith (PostgreSQL, Redis, Drizzle, better-auth). |
| `frontend/` | Next.js (App Router) admin app. |
| `contracts/openapi.json` | Backend OpenAPI contract. `frontend/contracts/openapi.json` must stay identical. |
| `docs/backend/`, `docs/frontend/` | Specs and rules. |
| `DECISIONS.md`, `BLOCKERS.md`, `IMPLEMENTATION_PROGRESS.md` | Trackers, each with a `# Backend` and a `# Frontend` section. IDs overlap between sections (D-0xx, B-0xx), so cite them with the section name. |

## Run the backend

```bash
cd backend
npm ci
cp .env.example .env     # set BETTER_AUTH_SECRET (>= 32 chars) and DATABASE_URL
npm run db:migrate
BOOTSTRAP_ORG_NAME=... BOOTSTRAP_VENUE_NAME=... BOOTSTRAP_TIMEZONE=Asia/Kolkata \
BOOTSTRAP_ADMIN_EMAIL=... BOOTSTRAP_ADMIN_NAME=... BOOTSTRAP_ADMIN_PASSWORD=... npm run bootstrap:admin
npm run start:dev
```

In production every admin must enroll TOTP before admin routes work. Full script list: `backend/README.md`.

## Run the frontend

```bash
cd frontend
npm install
NEXT_PUBLIC_API_MODE=mock npm run dev   # in-memory mock API; omit to use the real backend
```

Mock sign in: `admin@bookmyzone.test` / `demo-password`, MFA code `123456`. Checks: `npm run lint`, `npm run typecheck`, `npm run test`. Full command list: `frontend/README.md`.
