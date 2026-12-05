export interface PutOptions {
  /** Hex SHA-256 of the content. Stored with the object and verified by the adapter where it can. */
  sha256: string;
  contentType?: string;
}

export interface ObjectHead {
  size: number;
  /** Hex SHA-256 recorded at write time, or null when the object carries none. */
  sha256: string | null;
}

export type ObjectSource = { path: string } | { data: Buffer };

/**
 * Port for private object storage used by backups and exports. Keys are relative, slash-separated and validated
 * by `assertSafeKey`. Implementations: local filesystem (development, tests, single-host installs) and
 * S3-compatible (AWS S3 with optional SSE-KMS, MinIO).
 */
export interface ObjectStorage {
  readonly kind: 'local' | 's3';
  put(key: string, source: ObjectSource, opts: PutOptions): Promise<{ size: number }>;
  getBuffer(key: string): Promise<Buffer>;
  getToFile(key: string, destPath: string): Promise<void>;
  /** Returns null when the object does not exist. */
  head(key: string): Promise<ObjectHead | null>;
  delete(key: string): Promise<void>;
  /** Lists keys under a prefix (all pages). */
  list(prefix: string): Promise<string[]>;
}

export class StorageError extends Error {
  constructor(message: string, readonly code: 'not_found' | 'integrity' | 'invalid_key' | 'io') {
    super(message);
    this.name = 'StorageError';
  }
}

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._\-=/]{0,500}$/;

/** Rejects absolute paths, empty or dot segments and anything outside a conservative character set. */
export function assertSafeKey(key: string): void {
  if (!SAFE_KEY.test(key) || key.split('/').some((s) => s === '' || s === '.' || s === '..') || key.endsWith('/')) {
    throw new StorageError('invalid object key', 'invalid_key');
  }
}

export const BACKUP_STORAGE = Symbol('BACKUP_STORAGE');
export const EXPORT_STORAGE = Symbol('EXPORT_STORAGE');
