import type { ZodType } from 'zod';
import { AppException } from './errors/app-exception';

/** Validates untrusted input with a strict zod schema and maps failures to the INVALID_INPUT envelope. */
export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input ?? {});
  if (r.success) return r.data;
  throw new AppException('INVALID_INPUT', 'Request validation failed', {
    fieldErrors: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code })),
  });
}
