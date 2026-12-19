import { ApiError, networkError, normalizeError } from "./errors";
import { pathOnly, recordDiag } from "@/lib/diagnostics";

export interface TransportRequest {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Absolute path starting with /api/v1 or /api/auth. */
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

/** Transport returns the parsed JSON body or throws ApiError. HTTP and mock both implement it. */
export interface Transport {
  request(req: TransportRequest): Promise<unknown>;
}

export function buildUrl(path: string, query?: TransportRequest["query"]): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== "") params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Same-origin fetch transport. Cookies carry the session; no secrets in JS. */
export function createHttpTransport(fetchImpl: typeof fetch = (...a) => fetch(...a)): Transport {
  return {
    async request(req) {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (req.body !== undefined) headers["Content-Type"] = "application/json";
      if (req.idempotencyKey) headers["Idempotency-Key"] = req.idempotencyKey;

      let res: Response;
      try {
        res = await fetchImpl(buildUrl(req.path, req.query), {
          method: req.method,
          headers,
          credentials: "same-origin",
          body: req.body === undefined ? undefined : JSON.stringify(req.body),
          signal: req.signal,
        });
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") throw e;
        recordDiag({ kind: "network", method: req.method, path: pathOnly(req.path), message: e instanceof Error ? e.message : "network error" });
        throw networkError(e);
      }

      let parsed: unknown = undefined;
      const text = await res.text().catch(() => "");
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = undefined;
        }
      }
      if (!res.ok) {
        const err = normalizeError(res.status, parsed, res.headers);
        recordDiag({ kind: "http", method: req.method, path: pathOnly(req.path), status: res.status, code: err.code, message: err.message });
        throw err;
      }
      if (res.status === 204) return undefined;
      return parsed;
    },
  };
}

export { ApiError };
