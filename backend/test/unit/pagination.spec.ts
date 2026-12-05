import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '../../src/common/pagination';

const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

describe('decodeCursor', () => {
  it('round-trips a cursor with a UUID id', () => {
    const c = { t: '2026-01-01T00:00:00.000Z', id: '0b5e2f52-6c1a-4c33-9a54-0f6f3c0a9d11' };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
  });
  it('rejects a well-formed cursor whose id is not a UUID', () => {
    expect(() => decodeCursor(enc({ t: '2026-01-01T00:00:00Z', id: 'x' }))).toThrow(/Invalid cursor/);
    expect(() => decodeCursor(enc({ t: '2026-01-01T00:00:00Z', id: "1' or '1'='1" }))).toThrow(/Invalid cursor/);
  });
});
