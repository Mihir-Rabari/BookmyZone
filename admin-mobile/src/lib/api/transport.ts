import { cookieJar as defaultCookieJar, type SecureCookieJar } from "./cookie-jar";
import { ApiError, networkError, normalizeError } from "./errors";

export interface TransportRequest {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Absolute path starting with /api/v1 or /api/auth. */
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

/** Transport returns the parsed JSON body or throws ApiError. */
export interface Transport {
  request(req: TransportRequest): Promise<unknown>;
}

const UNSAFE_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
// Native OkHttp sends no Sec-Fetch-* headers, so Better Auth skips origin checks on first-factor login
// when Cookie and Origin are omitted (preventing intermittent INVALID_ORIGIN rejections on login).
const NO_ORIGIN_AUTH_PATHS = new Set(["/api/auth/sign-in/email"]);

function isOriginRejection(status: number, parsed: unknown): boolean {
  if (status !== 403 || !parsed || typeof parsed !== "object") return false;
  const obj = parsed as { code?: unknown; message?: unknown };
  return (
    obj.code === "INVALID_ORIGIN" ||
    (typeof obj.message === "string" && obj.message.includes("Untrusted request origin"))
  );
}

/** Explicit query-string builder (avoids URLSearchParams edge cases in React Native/Hermes). */
export function buildUrl(path: string, query?: TransportRequest["query"]): string {
  if (!query) return path;
  const pairs: string[] = [];
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== "") {
      pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
  }
  return pairs.length > 0 ? `${path}?${pairs.join("&")}` : path;
}

export interface RnTransportOptions {
  getBaseUrl: () => string;
  getAppOrigin: () => string;
  isWeb?: boolean;
  cookieJar?: SecureCookieJar;
  fetchImpl?: typeof fetch;
}

/**
 * React Native HTTP transport.
 * - Native: uses SecureCookieJar with `credentials: "omit"` and always sends `Origin: appOrigin`
 *   on unsafe methods so the backend CSRF/origin check passes.
 * - Web: uses browser cookies with `credentials: "include"`.
 */
export function createRnHttpTransport(opts: RnTransportOptions): Transport {
  const fetchImpl = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const jar = opts.cookieJar ?? defaultCookieJar;
  const isWeb = opts.isWeb ?? false;

  return {
    async request(req) {
      const skipOriginAndCookies = !isWeb && NO_ORIGIN_AUTH_PATHS.has(req.path);
      const headers: Record<string, string> = { Accept: "application/json" };
      if (req.body !== undefined) headers["Content-Type"] = "application/json";
      if (req.idempotencyKey) headers["Idempotency-Key"] = req.idempotencyKey;

      if (!isWeb && !skipOriginAndCookies) {
        await jar.load();
        const cookieHeader = jar.getCookieHeader();
        if (cookieHeader) headers["Cookie"] = cookieHeader;
        if (UNSAFE_METHODS.has(req.method)) {
          const origin = opts.getAppOrigin();
          if (origin) headers["Origin"] = origin;
        }
      }

      const base = opts.getBaseUrl().replace(/\/+$/, "");
      const url = `${base}${buildUrl(req.path, req.query)}`;

      const sendOnce = async () => {
        const controller = new AbortController();
        let timedOut = false;
        const onCallerAbort = () => controller.abort();
        if (req.signal) {
          if (req.signal.aborted) controller.abort();
          else req.signal.addEventListener("abort", onCallerAbort, { once: true });
        }
        const timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, 25_000);

        let res: Response;
        try {
          res = await fetchImpl(url, {
            method: req.method,
            headers,
            credentials: isWeb ? "include" : "omit",
            body: req.body === undefined ? undefined : JSON.stringify(req.body),
            signal: controller.signal,
          });
        } catch (e) {
          if (timedOut && !req.signal?.aborted) {
            throw networkError(new Error("Request timed out"));
          }
          if (e && typeof e === "object" && (e as { name?: string }).name === "AbortError") throw e;
          throw networkError(e);
        } finally {
          clearTimeout(timer);
          if (req.signal) req.signal.removeEventListener("abort", onCallerAbort);
        }

        if (!isWeb) {
          await jar.applyResponseHeaders(res.headers);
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
        return { res, parsed, text };
      };

      let result = await sendOnce();

      // The origin guard rejects before any mutation runs, so retrying once after a brief delay is safe.
      if (!isWeb && !skipOriginAndCookies && UNSAFE_METHODS.has(req.method) && isOriginRejection(result.res.status, result.parsed)) {
        console.warn("[bmz-http]", req.method, url, result.res.status, headers["Origin"] ?? "(none)", result.text);
        await new Promise((resolve) => setTimeout(resolve, 300));
        result = await sendOnce();
      }

      if (!result.res.ok) throw normalizeError(result.res.status, result.parsed, result.res.headers);
      if (result.res.status === 204) return undefined;
      return result.parsed;
    },
  };
}

export { ApiError };
