import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client, type S3ClientConfig,
} from '@aws-sdk/client-s3';
import type { S3Config } from '../../config/validation';
import { assertSafeKey, StorageError, type ObjectHead, type ObjectSource, type ObjectStorage, type PutOptions } from './object-storage';

/** Files above this size are streamed; smaller ones are buffered so plain-HTTP stubs can be signed. */
const BUFFER_LIMIT = 64 * 1024 * 1024;

export interface S3StorageOptions {
  bucket: string;
  /** Prepended to every key, for example `backups/`. */
  prefix: string;
  s3: S3Config;
}

/**
 * S3 adapter. Works with AWS S3 and S3-compatible stores through `endpoint` and `forcePathStyle`.
 * Every object is written with its SHA-256 both as the S3 checksum (verified by the server on upload) and as
 * `x-amz-meta-sha256` (verified here on download). With `kmsKeyId` set, objects use SSE `aws:kms`.
 * Not verified against real AWS S3 or KMS in this repository; see BLOCKERS.md B-005.
 */
export class S3Storage implements ObjectStorage {
  readonly kind = 's3' as const;
  private readonly client: S3Client;

  constructor(private readonly opts: S3StorageOptions, client?: S3Client) {
    const cfg: S3ClientConfig = {
      region: opts.s3.region,
      forcePathStyle: opts.s3.forcePathStyle,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 3,
    };
    if (opts.s3.endpoint) cfg.endpoint = opts.s3.endpoint;
    if (opts.s3.accessKeyId && opts.s3.secretAccessKey) cfg.credentials = { accessKeyId: opts.s3.accessKeyId, secretAccessKey: opts.s3.secretAccessKey };
    this.client = client ?? new S3Client(cfg);
  }

  private k(key: string): string {
    assertSafeKey(key);
    return `${this.opts.prefix}${key}`;
  }

  async put(key: string, source: ObjectSource, o: PutOptions): Promise<{ size: number }> {
    const size = 'data' in source ? source.data.length : (await stat(source.path)).size;
    const body: Buffer | Readable = 'data' in source ? source.data : size <= BUFFER_LIMIT ? await readFile(source.path) : createReadStream(source.path);
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.opts.bucket,
        Key: this.k(key),
        Body: body,
        ContentLength: size,
        ContentType: o.contentType ?? 'application/octet-stream',
        ChecksumSHA256: Buffer.from(o.sha256, 'hex').toString('base64'),
        Metadata: { sha256: o.sha256 },
        ...(this.opts.s3.kmsKeyId ? { ServerSideEncryption: 'aws:kms' as const, SSEKMSKeyId: this.opts.s3.kmsKeyId } : {}),
      }));
    } catch (err) {
      throw wrap(err);
    }
    return { size };
  }

  async getBuffer(key: string): Promise<Buffer> {
    const { body, sha256 } = await this.get(key);
    const chunks: Buffer[] = [];
    for await (const c of body) chunks.push(c as Buffer);
    const data = Buffer.concat(chunks);
    if (!sha256 || createHash('sha256').update(data).digest('hex') !== sha256) throw new StorageError('downloaded object failed its checksum', 'integrity');
    return data;
  }

  async getToFile(key: string, destPath: string): Promise<void> {
    const { body, sha256 } = await this.get(key);
    await mkdir(dirname(destPath), { recursive: true, mode: 0o700 });
    const hash = createHash('sha256');
    const tap = new Transform({ transform(chunk: Buffer, _enc, cb) { hash.update(chunk); cb(null, chunk); } });
    await pipeline(body, tap, createWriteStream(destPath, { mode: 0o600 }));
    if (!sha256 || hash.digest('hex') !== sha256) throw new StorageError('downloaded object failed its checksum', 'integrity');
  }

  private async get(key: string): Promise<{ body: Readable; sha256: string | null }> {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.opts.bucket, Key: this.k(key) }));
      return { body: r.Body as Readable, sha256: r.Metadata?.['sha256'] ?? null };
    } catch (err) {
      throw wrap(err);
    }
  }

  async head(key: string): Promise<ObjectHead | null> {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.opts.bucket, Key: this.k(key) }));
      return { size: Number(r.ContentLength ?? 0), sha256: r.Metadata?.['sha256'] ?? null };
    } catch (err) {
      const e = wrap(err);
      if (e.code === 'not_found') return null;
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.opts.bucket, Key: this.k(key) }));
    } catch (err) {
      throw wrap(err);
    }
  }

  async list(prefix: string): Promise<string[]> {
    const out: string[] = [];
    let token: string | undefined;
    try {
      do {
        const r = await this.client.send(new ListObjectsV2Command({ Bucket: this.opts.bucket, Prefix: `${this.opts.prefix}${prefix}`, ContinuationToken: token }));
        for (const o of r.Contents ?? []) if (o.Key) out.push(o.Key.slice(this.opts.prefix.length));
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
    } catch (err) {
      throw wrap(err);
    }
    return out.sort();
  }
}

function wrap(err: unknown): StorageError {
  if (err instanceof StorageError) return err;
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number }; message?: string };
  if (e.name === 'NoSuchKey' || e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return new StorageError('object not found', 'not_found');
  // Keep the SDK error name and status only; messages can echo request details.
  return new StorageError(`s3 request failed: ${e.name ?? 'Error'} (${e.$metadata?.httpStatusCode ?? 'no status'})`, 'io');
}
