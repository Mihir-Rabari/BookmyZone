import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * pg_dump and pg_restore 17 are needed by the backup specs (PG_BIN_DIR or PATH). Without them those specs cannot run. A missing
 * tool fails the run when REQUIRE_PG_TOOLS=1 (CI sets it) and otherwise skips with a loud warning, never silently.
 */
const binDir = process.env.PG_BIN_DIR ?? '';
export const haveTools = binDir
  ? existsSync(join(binDir, 'pg_dump')) && existsSync(join(binDir, 'pg_restore'))
  : ['pg_dump', 'pg_restore'].every((t) => (process.env.PATH ?? '').split(':').some((d) => existsSync(join(d, t))));

if (!haveTools) {
  if (process.env.REQUIRE_PG_TOOLS === '1') throw new Error('REQUIRE_PG_TOOLS=1 but pg_dump/pg_restore were not found (set PG_BIN_DIR)');
  console.warn('\n!!! pg_dump/pg_restore not found: the backup and restore specs are SKIPPED. Run backend/scripts/build-pgtools.sh and set PG_BIN_DIR, or set REQUIRE_PG_TOOLS=1 to make this an error.\n');
}
