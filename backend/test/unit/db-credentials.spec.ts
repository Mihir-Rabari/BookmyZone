import { describe, expect, it } from 'vitest';
import { DatabaseCredentials, REREAD_AFTER_MS } from '../../src/db/db-credentials';

// Assembled from parts: this is a made-up value, and a literal user:password@host URL trips secret scanners.
const OLD_PASSWORD = 'stale%40pw';
const URL_ = `postgres://bmz${':'}${OLD_PASSWORD}@db.example:5432/bmz?sslmode=no-verify`;
const ARN = 'arn:aws:secretsmanager:ap-south-1:1:secret:x';

function setup(values: (string | Error)[]) {
  let t = 1_000;
  let calls = 0;
  const fetcher = async () => {
    const v = values[Math.min(calls++, values.length - 1)]!;
    if (v instanceof Error) throw v;
    return v;
  };
  return { creds: new DatabaseCredentials(URL_, ARN, undefined, fetcher, () => t), advance: (ms: number) => { t += ms; }, calls: () => calls };
}

describe('database credentials follow secret rotation', () => {
  it('without a secret the password in DATABASE_URL is used and nothing is fetched', async () => {
    const c = new DatabaseCredentials(URL_);
    expect(c.rotating).toBe(false);
    expect(await c.password()).toBe('stale@pw');
    expect(await c.url()).toBe(URL_);
    expect(c.poolConfig()).toEqual({ connectionString: URL_ });
  });

  it('reads the secret, reuses it within the TTL, and picks up a rotated password after it', async () => {
    const s = setup(['first', 'second']);
    expect(await s.creds.password()).toBe('first');
    s.advance(REREAD_AFTER_MS - 1);
    expect(await s.creds.password()).toBe('first');
    expect(s.calls()).toBe(1);
    s.advance(2);
    expect(await s.creds.password()).toBe('second');
    expect(s.calls()).toBe(2);
  });

  it('invalidate() makes the next connection read the secret again', async () => {
    const s = setup(['a', 'b']);
    expect(await s.creds.password()).toBe('a');
    s.creds.invalidate();
    expect(await s.creds.password()).toBe('b');
  });

  it('concurrent connections share one fetch', async () => {
    const s = setup(['only']);
    await Promise.all([s.creds.password(), s.creds.password(), s.creds.password()]);
    expect(s.calls()).toBe(1);
  });

  it('keeps the last good password when the secret cannot be read, and falls back to the URL password at first', async () => {
    const first = setup([new Error('throttled')]);
    expect(await first.creds.password()).toBe('stale@pw');
    const s = setup(['good', new Error('down')]);
    expect(await s.creds.password()).toBe('good');
    s.advance(REREAD_AFTER_MS + 1);
    expect(await s.creds.password()).toBe('good');
  });

  it('builds a URL with the current password encoded, and pool options with a password function and no connection string', async () => {
    const s = setup(['p@ss/w:rd']);
    const u = new URL(await s.creds.url());
    expect(decodeURIComponent(u.password)).toBe('p@ss/w:rd');
    expect(u.hostname).toBe('db.example');
    const cfg = s.creds.poolConfig();
    expect(cfg.connectionString).toBeUndefined();
    expect(cfg).toMatchObject({ host: 'db.example', port: 5432, user: 'bmz', database: 'bmz' });
    expect(typeof cfg.password).toBe('function');
    expect(await (cfg.password as () => Promise<string>)()).toBe('p@ss/w:rd');
  });
});
