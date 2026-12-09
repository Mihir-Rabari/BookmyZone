import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { runMigrations } from '../../src/db/migrate';
import { createIsolatedDatabase } from '../helpers/test-app';

const drizzleDir = join(__dirname, '../../drizzle');
type Entry = { tag: string; when: number };
const journal = () => JSON.parse(readFileSync(join(drizzleDir, 'meta/_journal.json'), 'utf8')) as { entries: Entry[] };

describe('migration 0016 ordering', () => {
  it('0016 is stamped after 0017 so databases that applied 0017 first still pick it up', () => {
    const e = journal().entries;
    const w = (prefix: string) => e.find((x) => x.tag.startsWith(prefix))!.when;
    expect(w('0016_')).toBeGreaterThan(w('0017_'));
    expect(w('0017_')).toBeGreaterThan(w('0015_'));
  });

  it('applies 0016 to a database that already applied 0017 without it', async () => {
    const db = await createIsolatedDatabase();
    const pool = new Pool({ connectionString: db.url, max: 2 });
    const folder = mkdtempSync(join(tmpdir(), 'bmz-mig16-'));
    try {
      // Reproduce the old deployment: 0017 applied (timestamp below the fixed 0016), 0016 missing.
      cpSync(drizzleDir, folder, { recursive: true });
      const j = journal();
      const old = j.entries.filter((e) => !/^(0016|0018|0019|0020|0021|0022|0023|0024|0025|0026)_/.test(e.tag)); // the old deployment predates 0018 to 0026 (0018 to 0021 build on 0016; any later entry would lift the applied-timestamp watermark above 0016)
      writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify({ ...j, entries: old }));
      await migrate(drizzle(pool), { migrationsFolder: folder });
      expect((await pool.query(`select to_regclass('public.bundles') as t`)).rows[0].t).toBeNull();

      await runMigrations(db.url);
      expect((await pool.query(`select to_regclass('public.bundles') as t`)).rows[0].t).toBe('bundles');
      expect((await pool.query(`select to_regclass('public.loyalty_pools') as t`)).rows[0].t).toBe('loyalty_pools');
    } finally {
      await pool.end();
      rmSync(folder, { recursive: true, force: true });
      await db.drop();
    }
  });

  it('0016 is a no-op when its tables already exist (databases that applied it at the old timestamp)', async () => {
    const db = await createIsolatedDatabase();
    const pool = new Pool({ connectionString: db.url, max: 2 });
    try {
      await runMigrations(db.url);
      const sql = readFileSync(join(drizzleDir, '0016_bundles_pricing_loyalty_pools.sql'), 'utf8');
      await pool.query(sql);
      expect((await pool.query(`select count(*)::int as n from bundles`)).rows[0].n).toBe(0);
    } finally {
      await pool.end();
      await db.drop();
    }
  });
});
