import { AppException } from './errors/app-exception';

export interface Cursor {
  t: string;
  id: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}

export function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor;
    if (typeof c.t === 'string' && typeof c.id === 'string' && UUID_RE.test(c.id) && !Number.isNaN(Date.parse(c.t))) return c;
  } catch {
    /* fall through */
  }
  throw new AppException('INVALID_INPUT', 'Invalid cursor', { fieldErrors: [{ path: 'cursor', message: 'invalid cursor' }] });
}

export function parseLimit(raw: unknown): number {
  if (raw === undefined || raw === '') return 50;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    throw new AppException('INVALID_INPUT', 'limit must be 1..100', { fieldErrors: [{ path: 'limit', message: 'must be an integer 1..100' }] });
  }
  return n;
}
