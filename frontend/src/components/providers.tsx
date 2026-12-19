"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { installDiagHelper } from "@/lib/diagnostics";
import { ThemeProvider } from "@/design-system/theme/theme-provider";
import { ANONYMOUS, SessionProvider } from "@/lib/auth/session";
import { createQueryClient, markSessionAnonymous } from "@/lib/query/client";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";

export function AppProviders({ children }: { children: ReactNode }) {
  const [qc] = useState(() => {
    installDiagHelper();
    const client = createQueryClient(() => {
      // Session expired or revoked: drop all cached tenant data and mark anonymous.
      markSessionAnonymous(client, ANONYMOUS);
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
