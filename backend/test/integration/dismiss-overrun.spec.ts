import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

/** Overrun alerts are informational: staff can dismiss them in one tap. Other kinds still need a real resolution. */
describe('dismissing an attention case', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'dismiss', { stations: 1 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  let n = 0;
  const openCase = async (kind: string) => {
    const r = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(++n * 3), method: 'cash' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return (await pool.query(`insert into attention_cases (venue_id, booking_id, kind, state, dedupe_key, reason) values ($1, $2, $3, 'open', $4, 'test') returning id, version`, [f.v, r.json.booking.id, kind, `${kind}:${r.json.booking.id}`])).rows[0] as { id: string; version: string };
  };

  it('resolves an overrun alert as dismissed and audits who did it', async () => {
    const c = await openCase('overrun');
    const r = await f.post(`/attention/${c.id}/resolve`, { action: 'dismiss', expectedVersion: Number(c.version) }, f.admin, idem());
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.case).toMatchObject({ state: 'resolved', resolution: 'dismissed' });
    const open = (await f.get('/attention?state=open&kind=overrun')).json.items.map((x: any) => x.id);
    expect(open).not.toContain(c.id);
    const audit = (await pool.query(`select actor_user_id from audit_events where action = 'attention.dismiss' and entity_id = $1`, [c.id])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0].actor_user_id).toBeTruthy();
  });

  it('refuses to dismiss any other kind of case', async () => {
    const c = await openCase('missed_checkin');
    const r = await f.post(`/attention/${c.id}/resolve`, { action: 'dismiss', expectedVersion: Number(c.version) }, f.admin, idem());
    expect(r.status).toBe(422);
    expect(r.json.code).toBe('INVALID_TRANSITION');
    expect((await pool.query(`select state from attention_cases where id = $1`, [c.id])).rows[0].state).toBe('open');
  });
});
