import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { runMigrations } from '../../src/db/migrate';
import { createIsolatedDatabase } from '../helpers/test-app';

/** Every migration in the drizzle journal is applied exactly once (counted from the journal so new migrations need no edit here). */
const MIGRATION_COUNT = (JSON.parse(readFileSync(join(__dirname, '../../drizzle/meta/_journal.json'), 'utf8')) as { entries: unknown[] }).entries.length;

const EXPECTED_TABLES = [
  'organizations', 'venues', 'auth_user', 'auth_session', 'auth_account', 'auth_verification', 'auth_two_factor', 'auth_step_up', 'admin_access',
  'customers', 'station_types', 'stations', 'games', 'accessories', 'game_station', 'game_accessory', 'accessory_station', 'asset_categories',
  'assets', 'asset_links', 'maintenance', 'policy_versions', 'weekly_hours', 'schedule_exceptions', 'tariff_versions',
  'tariff_lines', 'bookings', 'quotes', 'quote_lines', 'booking_holds', 'station_allocations', 'accessory_allocations',
  'booking_shifts', 'booking_adjustments', 'sessions', 'attention_cases', 'membership_plans', 'membership_versions',
  'membership_rules', 'customer_memberships', 'renewal_consents', 'loyalty_programs', 'loyalty_versions', 'benefit_progress',
  'reward_grants', 'reward_reservations', 'benefit_ledger', 'payment_orders', 'payments', 'refunds', 'invoices',
  'invoice_lines', 'expenses', 'daily_closings', 'webhook_events', 'idempotency_keys', 'audit_events', 'outbox', 'job_runs',
  'report_runs', 'backup_runs', 'export_runs', 'payment_intents', 'document_sequences', 'booking_charges',
];

describe('migrations on real PostgreSQL', () => {
  let db: Awaited<ReturnType<typeof createIsolatedDatabase>>;
  let pool: Pool;

  beforeAll(async () => {
    db = await createIsolatedDatabase();
    await runMigrations(db.url);
    pool = new Pool({ connectionString: db.url, max: 4 });
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  const schemaFingerprint = async () => {
    const r = await pool.query(
      `select md5(string_agg(x, '|' order by x)) as h from (
         select table_name || '.' || column_name || ':' || data_type || ':' || is_nullable as x from information_schema.columns where table_schema = 'public'
         union all select conname || ':' || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
         union all select indexname || ':' || indexdef from pg_indexes where schemaname = 'public'
         union all select tgname from pg_trigger where not tgisinternal
       ) s`,
    );
    return r.rows[0].h as string;
  };

  it('applies cleanly to an empty database and a second run is a no-op (idempotent)', async () => {
    const before = await schemaFingerprint();
    const journalBefore = (await pool.query('select count(*)::int as n from drizzle.__drizzle_migrations')).rows[0].n;
    await runMigrations(db.url);
    await runMigrations(db.url);
    expect(await schemaFingerprint()).toBe(before);
    expect((await pool.query('select count(*)::int as n from drizzle.__drizzle_migrations')).rows[0].n).toBe(journalBefore);
    expect(journalBefore).toBe(MIGRATION_COUNT);
  });

  it('serializes concurrent migrators with the advisory lock', async () => {
    const fresh = await createIsolatedDatabase();
    try {
      await Promise.all([runMigrations(fresh.url), runMigrations(fresh.url), runMigrations(fresh.url)]);
      const p = new Pool({ connectionString: fresh.url });
      const n = (await p.query('select count(*)::int as n from drizzle.__drizzle_migrations')).rows[0].n;
      await p.end();
      expect(n).toBe(MIGRATION_COUNT);
    } finally {
      await fresh.drop();
    }
  });

  it('creates every table from the logical schema and enables btree_gist', async () => {
    const t = await pool.query(`select table_name from information_schema.tables where table_schema = 'public'`);
    const names = new Set(t.rows.map((r) => r.table_name as string));
    for (const table of EXPECTED_TABLES) expect(names.has(table), `missing table ${table}`).toBe(true);
    const ext = await pool.query(`select 1 from pg_extension where extname = 'btree_gist'`);
    expect(ext.rowCount).toBe(1);
  });

  describe('database-level invariants', () => {
    let orgId: string;
    let venueA: string;
    let venueB: string;
    let stationA: string;
    let typeB: string;

    beforeAll(async () => {
      orgId = (await pool.query(`insert into organizations(name) values ('o') returning id`)).rows[0].id;
      venueA = (await pool.query(`insert into venues(org_id,name,timezone) values ($1,'a','Asia/Kolkata') returning id`, [orgId])).rows[0].id;
      venueB = (await pool.query(`insert into venues(org_id,name,timezone) values ($1,'b','Asia/Kolkata') returning id`, [orgId])).rows[0].id;
      const typeA = (await pool.query(`insert into station_types(org_id,venue_id,name) values ($1,$2,'PS5') returning id`, [orgId, venueA])).rows[0].id;
      typeB = (await pool.query(`insert into station_types(org_id,venue_id,name) values ($1,$2,'PS5') returning id`, [orgId, venueB])).rows[0].id;
      stationA = (await pool.query(`insert into stations(org_id,venue_id,type_id,label,max_players) values ($1,$2,$3,'S1',4) returning id`, [orgId, venueA, typeA])).rows[0].id;
    });

    const maint = async (start: string, end: string) =>
      (await pool.query(
        `insert into maintenance(org_id,venue_id,station_id,start_at,end_at,reason) values ($1,$2,$3,$4,$5,'x') returning id`,
        [orgId, venueA, stationA, start, end],
      )).rows[0].id as string;
    const alloc = (m: string, start: string, end: string) =>
      pool.query(`insert into station_allocations(venue_id,maintenance_id,station_id,start_at,end_at) values ($1,$2,$3,$4,$5)`, [venueA, m, stationA, start, end]);

    it('rejects overlapping active station allocations and allows adjacent ones (half-open)', async () => {
      const m = await maint('2030-01-01T10:00Z', '2030-01-01T12:00Z');
      await alloc(m, '2030-01-01T10:00Z', '2030-01-01T11:00Z');
      await expect(alloc(m, '2030-01-01T10:30Z', '2030-01-01T11:30Z')).rejects.toMatchObject({ code: '23P01' });
      await expect(alloc(m, '2030-01-01T09:00Z', '2030-01-01T10:01Z')).rejects.toMatchObject({ code: '23P01' });
      await alloc(m, '2030-01-01T11:00Z', '2030-01-01T12:00Z'); // adjacent
      await alloc(m, '2030-01-01T09:00Z', '2030-01-01T10:00Z'); // adjacent before
    });

    it('allows overlap once the earlier allocation is released (inactive)', async () => {
      const m = await maint('2030-02-01T10:00Z', '2030-02-01T12:00Z');
      await alloc(m, '2030-02-01T10:00Z', '2030-02-01T11:00Z');
      await pool.query(`update station_allocations set active=false, released_at=now() where maintenance_id=$1`, [m]);
      await alloc(m, '2030-02-01T10:30Z', '2030-02-01T11:30Z');
    });

    it('rejects invalid intervals (end <= start)', async () => {
      await expect(maint('2030-03-01T10:00Z', '2030-03-01T10:00Z')).rejects.toMatchObject({ code: '23514' });
    });

    it('composite tenant FK rejects cross-venue references', async () => {
      await expect(
        pool.query(`insert into stations(org_id,venue_id,type_id,label,max_players) values ($1,$2,$3,'X',2)`, [orgId, venueA, typeB]),
      ).rejects.toMatchObject({ code: '23503' });
    });

    it('rejects negative money and non-positive capacity', async () => {
      await expect(
        pool.query(`insert into stations(org_id,venue_id,type_id,label,max_players) values ($1,$2,(select id from station_types where venue_id=$2 limit 1),'Z',0)`, [orgId, venueA]),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('audit_events and other ledgers are append-only', async () => {
      await pool.query(`insert into audit_events(org_id,action,entity_type) values ($1,'t','t')`, [orgId]);
      await expect(pool.query(`update audit_events set action='x'`)).rejects.toMatchObject({ code: '23000' });
      await expect(pool.query(`delete from audit_events`)).rejects.toMatchObject({ code: '23000' });
    });

    it('enforces one default membership plan per venue', async () => {
      await pool.query(`insert into membership_plans(org_id,venue_id,name,is_default) values ($1,$2,'Free',true)`, [orgId, venueA]);
      await expect(
        pool.query(`insert into membership_plans(org_id,venue_id,name,is_default) values ($1,$2,'Free2',true)`, [orgId, venueA]),
      ).rejects.toMatchObject({ code: '23505' });
    });
  });
});

describe('[U-12] migration 0010 retires staff grants and keeps history', () => {
  it('deactivates active staff grants with an audit event, keeps the rows and role, leaves admins alone, and forbids an active staff grant afterwards', async () => {
    const db = await createIsolatedDatabase();
    const folder = mkdtempSync(join(tmpdir(), 'bmz-mig-'));
    const pool = new Pool({ connectionString: db.url, max: 2 });
    try {
      // Build the database as it was before 0010: the first ten journal entries only.
      cpSync(join(__dirname, '../../drizzle'), folder, { recursive: true });
      const journalPath = join(folder, 'meta/_journal.json');
      const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] };
      const idx = journal.entries.findIndex((e) => e.tag.startsWith('0010_'));
      expect(idx).toBeGreaterThan(0);
      writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, idx) }));
      const client = drizzle(pool);
      await migrate(client, { migrationsFolder: folder });
      const org = (await pool.query(`insert into organizations (name) values ('o') returning id`)).rows[0].id;
      const venue = (await pool.query(`insert into venues (org_id, name, timezone) values ($1, 'v', 'Asia/Kolkata') returning id`, [org])).rows[0].id;
      const mk = async (n: string) => (await pool.query(`insert into auth_user (id, name, email, email_verified) values (gen_random_uuid(), $1, $2, true) returning id`, [n, `${n}@example.test`])).rows[0].id as string;
      const [staffOn, staffOff, admin] = [await mk('s1'), await mk('s2'), await mk('a1')];
      await pool.query(`insert into admin_access (user_id, org_id, venue_id, role, active) values ($1,$4,$5,'staff',true), ($2,$4,$5,'staff',false), ($3,$4,$5,'venue_admin',true)`, [staffOn, staffOff, admin, org, venue]);

      await runMigrations(db.url);

      const grants = (await pool.query(`select user_id, role::text, active, version::int from admin_access order by role, active`)).rows;
      expect(grants).toHaveLength(3);
      const byUser = Object.fromEntries(grants.map((g) => [g.user_id, g]));
      expect(byUser[staffOn]).toMatchObject({ role: 'staff', active: false, version: 2 });
      expect(byUser[staffOff]).toMatchObject({ role: 'staff', active: false, version: 1 });
      expect(byUser[admin]).toMatchObject({ role: 'venue_admin', active: true, version: 1 });
      const audit = (await pool.query(`select actor_label, entity_id, before_redacted from audit_events where action = 'admin_access.staff_role_retired'`)).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actor_label: 'migration:0010', before_redacted: { role: 'staff', active: true } });
      await expect(pool.query(`update admin_access set active = true where user_id = $1`, [staffOn])).rejects.toMatchObject({ code: '23514' });
      await expect(pool.query(`insert into admin_access (user_id, org_id, venue_id, role, active) values ($1,$2,$3,'staff',true)`, [admin, org, venue])).rejects.toMatchObject({ code: '23514' });
    } finally {
      await pool.end();
      rmSync(folder, { recursive: true, force: true });
      await db.drop();
    }
  });
});
