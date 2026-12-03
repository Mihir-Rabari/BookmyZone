import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StubObject { body: Buffer; headers: Record<string, string>; metadata: Record<string, string> }

/**
 * In-process S3-compatible stub (path-style): PutObject, GetObject, HeadObject, DeleteObject, ListObjectsV2.
 * It checks what a real endpoint would check for our usage: a SigV4 Authorization header is present, the body
 * matches `x-amz-checksum-sha256` (BadDigest otherwise), and it records the SSE headers so tests can assert them.
 * It does NOT validate SigV4 signatures, KMS permissions or encryption. It proves our client speaks the S3 wire
 * protocol it implements, not that AWS accepts it.
 */
export class S3Stub {
  readonly objects = new Map<string, StubObject>();
  readonly requests: { method: string; path: string; headers: IncomingMessage['headers'] }[] = [];
  /** When set, the next matching request fails with this status (for failure-path tests). */
  failNext: { method: string; status: number } | null = null;
  private server: Server | null = null;
  endpoint = '';

  constructor(readonly bucket = 'bmz-test-bucket') {}

  async start(): Promise<void> {
    this.server = createServer((req, res) => { void this.handle(req, res); });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    this.endpoint = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }

  private send(res: ServerResponse, status: number, body = '', headers: Record<string, string> = {}): void {
    res.writeHead(status, { 'content-length': Buffer.byteLength(body), ...headers });
    res.end(body);
  }

  private error(res: ServerResponse, status: number, code: string): void {
    this.send(res, status, `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`, { 'content-type': 'application/xml' });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.endpoint);
    const method = req.method ?? 'GET';
    this.requests.push({ method, path: url.pathname + url.search, headers: req.headers });
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    if (this.failNext && this.failNext.method === method) {
      const { status } = this.failNext;
      this.failNext = null;
      return this.error(res, status, 'InternalError');
    }
    if (!String(req.headers.authorization ?? '').startsWith('AWS4-HMAC-SHA256')) return this.error(res, 403, 'AccessDenied');
    const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
    if (parts[0] !== this.bucket) return this.error(res, 404, 'NoSuchBucket');
    const key = parts.slice(1).join('/');
    if (method === 'GET' && !key) return this.list(url, res);
    if (!key) return this.error(res, 400, 'InvalidRequest');
    if (method === 'PUT') {
      if (body.length !== Number(req.headers['content-length'] ?? -1)) return this.error(res, 400, 'IncompleteBody');
      const expected = req.headers['x-amz-checksum-sha256'];
      if (typeof expected === 'string' && createHash('sha256').update(body).digest('base64') !== expected) return this.error(res, 400, 'BadDigest');
      const metadata: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) if (k.startsWith('x-amz-meta-')) metadata[k.slice('x-amz-meta-'.length)] = String(v);
      const headers: Record<string, string> = {};
      for (const h of ['x-amz-server-side-encryption', 'x-amz-server-side-encryption-aws-kms-key-id', 'content-type']) if (req.headers[h]) headers[h] = String(req.headers[h]);
      this.objects.set(key, { body, headers, metadata });
      return this.send(res, 200, '', { etag: `"${createHash('md5').update(body).digest('hex')}"` });
    }
    const obj = this.objects.get(key);
    if (method === 'DELETE') { this.objects.delete(key); return this.send(res, 204); }
    if (!obj) return method === 'HEAD' ? this.send(res, 404) : this.error(res, 404, 'NoSuchKey');
    const meta: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj.metadata)) meta[`x-amz-meta-${k}`] = v;
    if (method === 'HEAD') {
      res.writeHead(200, { 'content-length': obj.body.length, ...meta });
      return void res.end();
    }
    if (method === 'GET') {
      res.writeHead(200, { 'content-length': obj.body.length, 'content-type': obj.headers['content-type'] ?? 'application/octet-stream', ...meta });
      return void res.end(obj.body);
    }
    return this.error(res, 405, 'MethodNotAllowed');
  }

  private list(url: URL, res: ServerResponse): void {
    const prefix = url.searchParams.get('prefix') ?? '';
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${this.bucket}</Name><Prefix>${prefix}</Prefix><KeyCount>${keys.length}</KeyCount><IsTruncated>false</IsTruncated>${keys.map((k) => `<Contents><Key>${k}</Key><Size>${this.objects.get(k)!.body.length}</Size></Contents>`).join('')}</ListBucketResult>`;
    this.send(res, 200, xml, { 'content-type': 'application/xml' });
  }
}
