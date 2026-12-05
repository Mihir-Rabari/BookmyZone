import { AppException } from './errors/app-exception';

/** Optimistic concurrency: the caller must have read the current version. */
export function assertVersion(current: number, expected: number, entity: string): void {
  if (Number(current) !== Number(expected)) {
    throw new AppException('VERSION_CONFLICT', `${entity} was modified by someone else; reload and retry`, {
      details: { currentVersion: Number(current) },
    });
  }
}
