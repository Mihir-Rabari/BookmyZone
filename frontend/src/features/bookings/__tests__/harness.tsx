import { expect } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createApiClient, setApiClientForTests, type ApiClient } from "@/lib/api";
import { createMockTransport } from "@/lib/api/mock";
import { SessionProvider, useSession } from "@/lib/auth/session";
import { nav } from "./nav-mock";

function Gate({ children }: { children: ReactNode }) {
  const s = useSession();
  return s.status === "authenticated" ? <>{children}</> : <p>Loading session</p>;
}

export interface Harness {
  api: ApiClient;
  qc: QueryClient;
}

/**
 * Renders a screen against the in-memory mock API with the real session provider.
 * Pass `wrap` to decorate or stub the ApiClient (for example to inject a 409).
 */
export async function renderScreen(ui: ReactElement, opts: { search?: string; wrap?: (api: ApiClient) => ApiClient } = {}): Promise<Harness> {
  nav.set(opts.search ?? "");
  const base = createApiClient(createMockTransport({ authenticated: true }));
  const api = opts.wrap ? opts.wrap(base) : base;
  setApiClientForTests(api);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: Infinity }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <SessionProvider>
        <TooltipProvider>
          <ToastProvider>
            <Gate>{ui}</Gate>
          </ToastProvider>
        </TooltipProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByText("Loading session")).not.toBeInTheDocument(), { timeout: 5000 });
  return { api, qc };
}
