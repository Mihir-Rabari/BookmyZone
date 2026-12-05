#!/usr/bin/env bash
# Regenerates ONLY the drizzle-kit generated migration (0001) when the schema changes before first release.
# After the first release migrations are additive: run `npm run db:generate` instead and never rewrite history.
set -euo pipefail
cd "$(dirname "$0")/.."
cp drizzle/0000_extensions.sql /tmp/bmz-ext.sql
cp drizzle/0002_constraints_and_triggers.sql /tmp/bmz-cons.sql
rm -rf drizzle
npx drizzle-kit generate --custom --name=extensions >/dev/null
cp /tmp/bmz-ext.sql drizzle/0000_extensions.sql
npx drizzle-kit generate --name=domain_schema >/dev/null
npx drizzle-kit generate --custom --name=constraints_and_triggers >/dev/null
cp /tmp/bmz-cons.sql drizzle/0002_constraints_and_triggers.sql
