"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { installDiagHelper, recordDiag } from "@/lib/diagnostics";
import { queryKeys } from "@/lib/query/keys";
import { ThemeProvider } from "@/design-system/theme/theme-provider";
import { ANONYMOUS, SessionProvider, fetchSessionState } from "@/lib/auth/session";
import { createQueryClient, markSessionAnonymous } from "@/lib/query/client";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";

export function AppProviders({ children }: { children: ReactNode }) {
  const [qc] = useState(() => {
    installDiagHelper();
    let lastRecheck = 0;
    const signOut = () => {
      recordDiag({ kind: "signed-out", message: "signed out after a 401 the server confirmed" });
      markSessionAnonymous(client, ANONYMOUS);
    };
    const client = createQueryClient(() => {
      // One request answering 401 must not sign the user out while the session is still valid (a request can race a session change
      // such as the two-factor step). Ask the server first; only sign out if it agrees. A recheck is allowed once per 30 seconds.
      const now = Date.now();
      if (now - lastRecheck < 30_000) {
        signOut();
        return;
      }
      lastRecheck = now;
      void fetchSessionState().then(
        (s) => {
          if (s.kind === "authenticated") {
            recordDiag({ kind: "http", message: "401 on a data request but the session is still valid: kept signed in and reloaded" });
            void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== queryKeys.session[0] });
          } else {
            signOut();
          }
        },
        () => markSessionAnonymous(client, ANONYMOUS),
      );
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
