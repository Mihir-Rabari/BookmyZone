import { z, type ZodType } from 'zod';
import { AppException } from './errors/app-exception';

/** Validates untrusted input with a strict zod schema and maps failures to the INVALID_INPUT envelope. */
export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input ?? {});
  if (r.success) return r.data;
  throw new AppException('INVALID_INPUT', 'Request validation failed', {
    fieldErrors: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code })),
  });
}

/** Stored in NOT NULL reason columns when staff gave none (a reason is never mandatory; the audit event keeps null). */
export const NO_REASON = 'No reason given';

/** A reason is always optional: trimmed, max 500, and a blank or null value counts as "none" (undefined). */
export const optionalReason = z.preprocess(
  (v) => (v === null || (typeof v === 'string' && v.trim() === '') ? undefined : v),
  z.string().trim().max(500).optional(),
);
