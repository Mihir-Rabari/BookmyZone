import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { ToastProvider } from "@/components/ui/toast";
import { setApiClientForTests } from "@/lib/api";
import { createApiClient, type ApiClient } from "@/lib/api/client";
import { createMockTransport } from "@/lib/api/mock";

/** Test-only helper: render a resources/config screen against the in-memory mock API. */
export function renderWithMock(ui: ReactElement, wrap?: (c: ApiClient) => ApiClient) {
  const real = createApiClient(createMockTransport({ authenticated: true }));
  const api = wrap ? wrap(real) : real;
  setApiClientForTests(api);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
  return { api, real, qc, ...view };
}

export const sessionMock = (role: "owner" | "operator" = "owner") => ({
  useVenueId: () => "v-1",
  useVenue: () => ({ id: "v-1", name: "Venue", timezone: "Asia/Kolkata" }),
  useSession: () => ({
    can: (p?: string) => role === "owner" || !p || p === "operations.manage",
    session: { mfaVerified: true, user: { id: "u", name: "Admin", email: "a@b.c", role }, venues: [] },
    venueId: "v-1",
  }),
});

// jsdom lacks these; Radix Select calls them when opened.
const proto = Element.prototype as unknown as Record<string, unknown>;
proto.hasPointerCapture ??= () => false;
proto.setPointerCapture ??= () => undefined;
proto.releasePointerCapture ??= () => undefined;
proto.scrollIntoView ??= () => undefined;
