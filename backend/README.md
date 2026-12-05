# BookMyZone backend

Admin-only NestJS modular monolith. See `../IMPLEMENTATION_PLAN.md`, `../DECISIONS.md` and `../docs/backend/` for design and rules.

## Quick start
```bash
cd backend
npm ci
cp .env.example .env            # set BETTER_AUTH_SECRET (>= 32 chars) and DATABASE_URL
npm run db:migrate              # applies drizzle/ migrations (idempotent)
BOOTSTRAP_ORG_NAME=... BOOTSTRAP_VENUE_NAME=... BOOTSTRAP_TIMEZONE=Asia/Kolkata \
BOOTSTRAP_ADMIN_EMAIL=... BOOTSTRAP_ADMIN_NAME=... BOOTSTRAP_ADMIN_PASSWORD=... npm run bootstrap:admin
npm run start:dev
```
In production (`NODE_ENV=production`) every admin must enroll TOTP (`/api/auth/two-factor/enable`, then `/verify-totp`) before any admin route works.

## Scripts
| Script | Purpose |
|---|---|
| `npm run typecheck`, `npm run lint`, `npm run build` | static gates |
| `npm run test:unit` | pure unit tests |
| `npm run test:integration`, `npm run test:concurrency` | start a real PostgreSQL and Redis (`scripts/with-services.mjs`), then run Vitest |
| `npm run smoke:dist` | migrate + boot compiled output + readiness check |
| `npm run db:generate` | new additive migration from schema changes (never edit generated SQL) |
| `npm run openapi:generate` / `openapi:check` | write / verify `../contracts/openapi.json` |

`with-services.mjs` needs a `redis-server` binary: put one on `PATH`, set `REDIS_SERVER_BIN`, or run `scripts/build-redis.sh`. PostgreSQL comes from the `embedded-postgres` npm binaries and is started as an unprivileged user (uid 1000 when run as root; override with `PG_RUN_UID`/`PG_RUN_GID`).
