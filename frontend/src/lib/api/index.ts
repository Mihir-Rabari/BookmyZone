import { createApiClient, type ApiClient } from "./client";
import { createWireTransport } from "./wire";
import { createHttpTransport, type Transport, type TransportRequest } from "./transport";

export * from "./client";
export * from "./errors";
export * from "./idempotency";
export * from "./error-messages";
export type * from "./schemas";

/**
 * Lazily loads the mock transport. The branch is guarded by NODE_ENV, which Next.js
 * inlines at build time, so production bundles contain neither the branch nor ./mock.
 */
function createMockBackedTransport(): Transport {
  let loaded: Promise<Transport> | null = null;
  return {
    async request(req: TransportRequest) {
      if (process.env.NODE_ENV !== "production") {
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
  const mock = process.env.NEXT_PUBLIC_API_MODE === "mock" && process.env.NODE_ENV !== "production";
  singleton = createApiClient(mock ? createMockBackedTransport() : createWireTransport(createHttpTransport()));
  return singleton;
}

export function isMockMode(): boolean {
  return process.env.NEXT_PUBLIC_API_MODE === "mock" && process.env.NODE_ENV !== "production";
}

/** Test helper: replace or reset the singleton. */
export function setApiClientForTests(client: ApiClient | null): void {
  singleton = client;
}
