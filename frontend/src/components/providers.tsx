"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ThemeProvider } from "@/design-system/theme/theme-provider";
import { ANONYMOUS, SessionProvider } from "@/lib/auth/session";
import { createQueryClient } from "@/lib/query/client";
import { queryKeys } from "@/lib/query/keys";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";

export function AppProviders({ children }: { children: ReactNode }) {
  const [qc] = useState(() => {
    const client = createQueryClient(() => {
      // Session expired or revoked: drop all cached tenant data and mark anonymous.
      client.clear();
      client.setQueryData(queryKeys.session, ANONYMOUS);
    });
    return client;
  });
  return (
    <ThemeProvider>
      <QueryClientProvider client={qc}>
        <SessionProvider>
          <TooltipProvider delayDuration={300}>
            <ToastProvider>{children}</ToastProvider>
          </TooltipProvider>
        </SessionProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
