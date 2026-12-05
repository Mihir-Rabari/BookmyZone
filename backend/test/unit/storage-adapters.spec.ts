import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalFsStorage } from '../../src/integrations/storage/local-storage';
import { assertSafeKey, StorageError, type ObjectStorage } from '../../src/integrations/storage/object-storage';
import { S3Storage } from '../../src/integrations/storage/s3-storage';
import { S3Stub } from '../helpers/s3-stub';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const stub = new S3Stub();
let dir: string;
const s3Config = (over: Record<string, unknown> = {}) => ({ region: 'us-east-1', endpoint: stub.endpoint, forcePathStyle: true, kmsKeyId: undefined, accessKeyId: 'AKIATESTTESTTESTTEST', secretAccessKey: 'test-secret', ...over });

beforeAll(async () => {
  await stub.start();
  dir = mkdtempSync(join(tmpdir(), 'bmz-storage-'));
});
afterAll(async () => {
  await stub.stop();
  rmSync(dir, { recursive: true, force: true });
});

const adapters: [string, () => ObjectStorage][] = [
  ['local filesystem', () => new LocalFsStorage(join(dir, 'local'))],
  ['S3-compatible stub', () => new S3Storage({ bucket: stub.bucket, prefix: 'backups/', s3: s3Config() })],
];

describe.each(adapters)('ObjectStorage contract: %s', (_name, make) => {
  it('stores, heads, lists, reads back and deletes, with the checksum kept alongside', async () => {
    const st = make();
    const data = Buffer.from('hello backup');
    expect(await st.head('a/one.bin')).toBeNull();
    await expect(st.put('a/one.bin', { data }, { sha256: sha(data) })).resolves.toEqual({ size: data.length });
    expect(await st.head('a/one.bin')).toEqual({ size: data.length, sha256: sha(data) });
    expect((await st.getBuffer('a/one.bin')).toString()).toBe('hello backup');
    const src = join(dir, `src-${st.kind}.bin`);
    writeFileSync(src, 'from a file');
    await st.put('a/two.bin', { path: src }, { sha256: sha(Buffer.from('from a file')) });
    const out = join(dir, `out-${st.kind}.bin`);
    await st.getToFile('a/two.bin', out);
    expect(readFileSync(out, 'utf8')).toBe('from a file');
    expect(await st.list('a/')).toEqual(['a/one.bin', 'a/two.bin']);
    expect(await st.list('zzz')).toEqual([]);
    await st.delete('a/one.bin');
    expect(await st.head('a/one.bin')).toBeNull();
    await expect(st.getBuffer('a/one.bin')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refuses a body that does not match the declared checksum', async () => {
    const st = make();
    await expect(st.put('bad/x.bin', { data: Buffer.from('abc') }, { sha256: sha(Buffer.from('other')) })).rejects.toBeInstanceOf(StorageError);
    expect(await st.head('bad/x.bin')).toBeNull();
  });

  it.each(['../escape', '/abs', 'a//b', 'a/./b', 'a/../b', '', 'a/', 'has space', 'x\u0000y'])('rejects the unsafe key %j', async (key) => {
    const st = make();
    await expect(st.put(key, { data: Buffer.from('x') }, { sha256: sha(Buffer.from('x')) })).rejects.toMatchObject({ code: 'invalid_key' });
    await expect(st.getBuffer(key)).rejects.toMatchObject({ code: 'invalid_key' });
  });
});

describe('local adapter integrity', () => {
  it('verifies the sidecar on read and fails closed when it is missing or does not match', async () => {
    const st = new LocalFsStorage(join(dir, 'local-integrity'));
    const data = Buffer.from('local content');
    await st.put('x/a.bin', { data }, { sha256: sha(data) });
    const file = join(dir, 'local-integrity', 'x', 'a.bin');
    writeFileSync(file, 'tampered!!!!!');
    await expect(st.getBuffer('x/a.bin')).rejects.toMatchObject({ code: 'integrity' });
    await expect(st.getToFile('x/a.bin', join(dir, 'li-out.bin'))).rejects.toMatchObject({ code: 'integrity' });
    rmSync(`${file}.sha256`);
    writeFileSync(file, data);
    await expect(st.getBuffer('x/a.bin')).rejects.toMatchObject({ code: 'integrity' });
    await expect(st.getBuffer('x/missing.bin')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('S3 adapter specifics', () => {
  it('sends the SHA-256 checksum, metadata and path-style addressing', async () => {
    const st = new S3Storage({ bucket: stub.bucket, prefix: 'p/', s3: s3Config() });
    const data = Buffer.from('payload');
    await st.put('k.bin', { data }, { sha256: sha(data) });
    const put = stub.requests.filter((r) => r.method === 'PUT').at(-1)!;
    expect(put.path.split('?')[0]).toBe(`/${stub.bucket}/p/k.bin`);
    expect(put.headers['x-amz-checksum-sha256']).toBe(createHash('sha256').update(data).digest('base64'));
    expect(put.headers['x-amz-meta-sha256']).toBe(sha(data));
    expect(put.headers['x-amz-server-side-encryption']).toBeUndefined(); // no KMS key configured
    expect(stub.objects.get('p/k.bin')!.body.equals(data)).toBe(true);
  });

  it('requests SSE aws:kms with the configured key id', async () => {
    const st = new S3Storage({ bucket: stub.bucket, prefix: 'kms/', s3: s3Config({ kmsKeyId: 'arn:aws:kms:us-east-1:111122223333:key/test-key' }) });
    const data = Buffer.from('secret');
    await st.put('k.bin', { data }, { sha256: sha(data) });
    expect(stub.objects.get('kms/k.bin')!.headers).toMatchObject({
      'x-amz-server-side-encryption': 'aws:kms',
      'x-amz-server-side-encryption-aws-kms-key-id': 'arn:aws:kms:us-east-1:111122223333:key/test-key',
    });
  });

  it('detects an object that was altered at rest when it is downloaded', async () => {
    const st = new S3Storage({ bucket: stub.bucket, prefix: 'tamper/', s3: s3Config() });
    const data = Buffer.from('0123456789');
    await st.put('t.bin', { data }, { sha256: sha(data) });
    stub.objects.get('tamper/t.bin')!.body = Buffer.from('0123456780');
    await expect(st.getBuffer('t.bin')).rejects.toMatchObject({ code: 'integrity' });
    await expect(st.getToFile('t.bin', join(dir, 'tampered.bin'))).rejects.toMatchObject({ code: 'integrity' });
  });

  it('treats an object without checksum metadata as an integrity error', async () => {
    const st = new S3Storage({ bucket: stub.bucket, prefix: 'nometa/', s3: s3Config() });
    const data = Buffer.from('no metadata here');
    await st.put('m.bin', { data }, { sha256: sha(data) });
    stub.objects.get('nometa/m.bin')!.metadata = {};
    await expect(st.getBuffer('m.bin')).rejects.toMatchObject({ code: 'integrity' });
    await expect(st.getToFile('m.bin', join(dir, 'nometa.bin'))).rejects.toMatchObject({ code: 'integrity' });
  });

  it('surfaces a server error as a redacted io error', async () => {
    const st = new S3Storage({ bucket: stub.bucket, prefix: 'err/', s3: s3Config({ endpoint: stub.endpoint }) });
    stub.failNext = { method: 'PUT', status: 400 };
    const e = await st.put('e.bin', { data: Buffer.from('x') }, { sha256: sha(Buffer.from('x')) }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(StorageError);
    expect((e as StorageError).code).toBe('io');
    expect((e as StorageError).message).not.toContain(stub.endpoint);
  });

  it('a request without credentials is rejected by the endpoint (the stub requires a SigV4 header)', async () => {
    const st = new S3Storage({ bucket: stub.bucket, prefix: 'x/', s3: s3Config({ accessKeyId: undefined, secretAccessKey: undefined }) });
    await expect(st.head('nope.bin')).rejects.toBeInstanceOf(StorageError);
  });
});

describe('assertSafeKey', () => {
  it('accepts normal backup and export keys', () => {
    expect(() => assertSafeKey('bmz-2026-12-03T08-00-00-000Z-ab12cd34.dump')).not.toThrow();
    expect(() => assertSafeKey('0f8fad5b-d9cb-469f-a165-8ae0d5a1b2f3/0f8fad5b.csv')).not.toThrow();
  });
});
