import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { assertSafeKey, StorageError, type ObjectHead, type ObjectSource, type ObjectStorage, type PutOptions } from './object-storage';

/** Filesystem adapter. Files are 0600 in 0700 directories; the checksum lives in a `<key>.sha256` sidecar. */
export class LocalFsStorage implements ObjectStorage {
  readonly kind = 'local' as const;
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    assertSafeKey(key);
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw new StorageError('invalid object key', 'invalid_key');
    return p;
  }

  async put(key: string, source: ObjectSource, opts: PutOptions): Promise<{ size: number }> {
    const dest = this.path(key);
    await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
    const tmp = `${dest}.tmp-${process.pid}-${Date.now()}`;
    try {
      if ('data' in source) await writeFile(tmp, source.data, { mode: 0o600 });
      else await copyFile(source.path, tmp);
      const sha = await sha256Of(tmp);
      if (sha !== opts.sha256) throw new StorageError('checksum mismatch while storing object', 'integrity');
      await chmod(tmp, 0o600);
      await rename(tmp, dest);
      await writeFile(`${dest}.sha256`, sha, { mode: 0o600 });
      return { size: (await stat(dest)).size };
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }

  async getBuffer(key: string): Promise<Buffer> {
    const p = this.path(key);
    try {
      const data = await readFile(p);
      const want = await this.sidecar(p);
      if (!want || createHash('sha256').update(data).digest('hex') !== want) throw new StorageError('stored object failed its checksum', 'integrity');
      return data;
    } catch (err) {
      throw notFoundOr(err);
    }
  }

  async getToFile(key: string, destPath: string): Promise<void> {
    const p = this.path(key);
    try {
      const want = await this.sidecar(p);
      if (!want || (await sha256Of(p)) !== want) throw new StorageError('stored object failed its checksum', 'integrity');
      await mkdir(dirname(destPath), { recursive: true, mode: 0o700 });
      await copyFile(p, destPath);
    } catch (err) {
      throw notFoundOr(err);
    }
  }

  /** Recorded checksum of a stored file; null when the sidecar is missing. A missing object itself surfaces as not_found. */
  private async sidecar(p: string): Promise<string | null> {
    await stat(p);
    return readFile(`${p}.sha256`, 'utf8').then((s) => s.trim(), () => null);
  }

  async head(key: string): Promise<ObjectHead | null> {
    const p = this.path(key);
    try {
      const size = (await stat(p)).size;
      const sha256 = await readFile(`${p}.sha256`, 'utf8').then((s) => s.trim(), () => null);
      return { size, sha256 };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    const p = this.path(key);
    await rm(p, { force: true });
    await rm(`${p}.sha256`, { force: true });
  }

  async list(prefix: string): Promise<string[]> {
    const out: string[] = [];
    const walk = async (rel: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(join(this.root, rel), { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw err;
      }
      for (const e of entries) {
        const k = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(k);
        else if (!e.name.endsWith('.sha256') && !e.name.includes('.tmp-') && k.startsWith(prefix)) out.push(k);
      }
    };
    await walk('');
    return out.sort();
  }
}

function notFoundOr(err: unknown): unknown {
  return (err as NodeJS.ErrnoException).code === 'ENOENT' ? new StorageError('object not found', 'not_found') : err;
}

function sha256Of(path: string): Promise<string> {
  return new Promise((res, rej) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (d) => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex')));
  });
}
