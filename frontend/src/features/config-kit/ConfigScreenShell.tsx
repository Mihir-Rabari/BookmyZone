"use client";

import type { ReactNode } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { ErrorState, ForbiddenState, LoadingState } from "@/components/ui/states";
import type { ConfigDoc, ConfigKind } from "@/lib/api/schemas";
import { useSession } from "@/lib/auth/session";
import { useConfig } from "@/lib/query/hooks";

/** Permission gate plus loading and error states for screens backed by a versioned config document. */
export function ConfigScreenShell({
  path,
  kind,
  children,
}: {
  path: string;
  kind: ConfigKind;
  children: (doc: ConfigDoc, reload: () => Promise<unknown>) => ReactNode;
}) {
  const { can } = useSession();
  const q = useConfig(kind);
  if (!can("config.manage")) {
    return (
      <ScreenFrame path={path}>
        <ForbiddenState />
      </ScreenFrame>
    );
  }
  return (
    <ScreenFrame path={path}>
      {q.isPending ? <LoadingState label="Loading configuration" /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : children(q.data, () => q.refetch())}
    </ScreenFrame>
  );
}
