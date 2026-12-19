import { Platform } from "react-native";
import { isStepUpRequired, requestStepUp } from "@/lib/auth/step-up";
import { getServerConfig, subscribeServerConfig } from "@/lib/config/server";
import { createApiClient, type ApiClient } from "./client";
import { createRnHttpTransport, type Transport, type TransportRequest } from "./transport";
import { createWireTransport } from "./wire";

export * from "./client";
export * from "./errors";
export * from "./idempotency";
export * from "./error-messages";
export type * from "./schemas";

/**
 * When the backend requires a fresh TOTP code for a sensitive action
 * (401 MFA_REQUIRED with reason step_up_required), ask the user and replay once.
 */
export function withStepUp(inner: Transport): Transport {
  return {
    async request(req: TransportRequest) {
      try {
        return await inner.request(req);
      } catch (e) {
        if (!isStepUpRequired(e) || !(await requestStepUp())) throw e;
        return inner.request(req);
      }
    },
  };
}

let httpSingleton: Transport | null = null;
let clientSingleton: ApiClient | null = null;

/** Shared RN HTTP transport (with step-up retry) used by both ApiClient and BarApi. */
export function getHttpTransport(): Transport {
  if (!httpSingleton) {
    httpSingleton = withStepUp(
      createRnHttpTransport({
        getBaseUrl: () => getServerConfig().apiBaseUrl,
        getAppOrigin: () => getServerConfig().appOrigin,
        isWeb: Platform.OS === "web",
      }),
    );
  }
  return httpSingleton;
}

/** App-wide typed ApiClient backed by the exact same wire adapter as the web admin console. */
export function getApiClient(): ApiClient {
  if (!clientSingleton) {
    clientSingleton = createApiClient(createWireTransport(getHttpTransport()));
  }
  return clientSingleton;
}

/** Reset singletons when server configuration changes. */
export function resetApiClient(): void {
  httpSingleton = null;
  clientSingleton = null;
}

subscribeServerConfig(() => {
  resetApiClient();
});
