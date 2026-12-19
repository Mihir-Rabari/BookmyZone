import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const log = new Logger('HttpAudit');
const MAX_CAPTURE = 2048;

/** Which cookies the request carried, by name only (never values). */
function cookieNames(header: string | undefined): string[] {
  if (!header) return [];
  return header
    .split(';')
    .map((c) => c.split('=')[0]?.trim() ?? '')
    .filter((n) => n.length > 0 && n.length < 64);
}

function originOf(v: string | undefined): string | undefined {
  if (!v) return undefined;
  try {
    return new URL(v).origin;
  } catch {
    return 'invalid';
  }
}

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return typeof v === 'string' ? v.slice(0, 160) : undefined;
}

/** Reads `code` and `message` out of a JSON error body; nothing else is kept. */
function errorFields(body: string): { code?: string; message?: string } {
  try {
    const j = JSON.parse(body) as { code?: unknown; message?: unknown; error?: { code?: unknown; message?: unknown } };
    const code = j.error?.code ?? j.code;
    const message = j.error?.message ?? j.message;
    return {
      code: typeof code === 'string' ? code.slice(0, 80) : undefined,
      message: typeof message === 'string' ? message.slice(0, 200) : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Security log for the requests that matter when someone is locked out or probing:
 * every /api/auth/* call (Better Auth is mounted on Express ahead of the Nest request logger, so these were never logged),
 * and every 401, 403 and 429 anywhere. One line per request with method, path (no query), status, error code and message,
 * client address, user agent, origin and the names (never values) of the cookies sent. Request bodies are never read.
 */
export function requestAuditLog(req: Request, res: Response, next: NextFunction): void {
  const started = Date.now();
  const path = (req.originalUrl ?? req.url).split('?')[0] ?? '';
  const isAuth = path.startsWith('/api/auth/');
  let captured = '';
  const write = res.write.bind(res) as (...a: unknown[]) => boolean;
  const end = res.end.bind(res) as (...a: unknown[]) => Response;
  const keep = (chunk: unknown): void => {
    if (res.statusCode < 400 || captured.length >= MAX_CAPTURE || chunk == null || typeof chunk === 'function') return;
    const text = chunk instanceof Uint8Array ? Buffer.from(chunk).toString('utf8') : typeof chunk === 'string' ? chunk : '';
    captured += text.slice(0, MAX_CAPTURE - captured.length);
  };
  (res as unknown as { write: (...a: unknown[]) => boolean }).write = (...a: unknown[]) => {
    keep(a[0]);
    return write(...a);
  };
  (res as unknown as { end: (...a: unknown[]) => Response }).end = (...a: unknown[]) => {
    keep(a[0]);
    return end(...a);
  };
  res.on('finish', () => {
    const status = res.statusCode;
    if (!isAuth && status !== 401 && status !== 403 && status !== 429) return;
    const fwd = req.headers['x-forwarded-for'];
    const entry = {
      event: isAuth ? 'auth.request' : 'http.denied',
      method: req.method,
      path,
      status,
      ms: Date.now() - started,
      ...(status >= 400 ? errorFields(captured) : {}),
      ip: req.ip,
      cfIp: header(req, 'cf-connecting-ip'),
      cfCountry: header(req, 'cf-ipcountry'),
      cfRay: header(req, 'cf-ray'),
      trueClientIp: header(req, 'true-client-ip'),
      realIp: header(req, 'x-real-ip'),
      forwardedFor: typeof fwd === 'string' ? fwd.slice(0, 120) : undefined,
      forwardedHost: header(req, 'x-forwarded-host'),
      forwardedProto: header(req, 'x-forwarded-proto'),
      host: header(req, 'host'),
      secFetchSite: header(req, 'sec-fetch-site'),
      secFetchMode: header(req, 'sec-fetch-mode'),
      ua: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 160) : undefined,
      origin: typeof req.headers.origin === 'string' ? req.headers.origin.slice(0, 120) : undefined,
      refererOrigin: originOf(typeof req.headers.referer === 'string' ? req.headers.referer : undefined),
      cookies: cookieNames(req.headers.cookie),
    };
    if (status >= 400) log.warn(entry);
    else log.log(entry);
  });
  next();
}
