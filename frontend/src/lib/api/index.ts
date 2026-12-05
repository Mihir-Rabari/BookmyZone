import { createApiClient, type ApiClient } from "./client";
import { createWireTransport } from "./wire";
import { createHttpTransport, type Transport, type TransportRequest } from "./transport";

export * from "./client";
export * from "./errors";
export * from "./idempotency";
export * from "./error-messages";
export type * from "./schemas";

/**
 * The mock adapter is legal under `next dev`/tests and in the dedicated e2e build
 * (`npm run build:e2e`, BMZ_E2E=1, separate dist dir). Both NODE_ENV and
 * NEXT_PUBLIC_BMZ_E2E are inlined by Next.js at build time, so a normal production build
 * contains neither the branch nor ./mock (checked by `npm run check:bundle`).
 */
const mockAllowed = () => process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_BMZ_E2E === "1";

/** Lazily loads the mock transport. */
function createMockBackedTransport(): Transport {
  let loaded: Promise<Transport> | null = null;
  return {
    async request(req: TransportRequest) {
      if (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_BMZ_E2E === "1") {
        loaded ??= import("./mock").then((m) => m.createMockTransport());
        return (await loaded).request(req);
      }
      throw new Error("Mock API adapter is disabled in production builds.");
    },
  };
}

let singleton: ApiClient | null = null;

/** Returns the app-wide ApiClient: HTTP in production, mock only when NEXT_PUBLIC_API_MODE=mock in dev/test. */
export function getApiClient(): ApiClient {
  if (singleton) return singleton;
  const mock = isMockMode();
  singleton = createApiClient(mock ? createMockBackedTransport() : createWireTransport(createHttpTransport()));
  return singleton;
}

export function isMockMode(): boolean {
  return process.env.NEXT_PUBLIC_API_MODE === "mock" && mockAllowed();
}

/** Test helper: replace or reset the singleton. */
export function setApiClientForTests(client: ApiClient | null): void {
  singleton = client;
}
