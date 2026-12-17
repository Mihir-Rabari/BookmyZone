"use client";

import type { ReactNode } from "react";
import { FeatureBoundary } from "@/components/feedback/feature-boundary";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/states";
import { ADMIN_ROUTES } from "@/lib/routes";

/**
 * Standard frame for every admin screen: PageHeader from the route registry, a
 * render-error boundary, and a visible "not built yet" state until the owning
 * feature supplies children. Screen owners edit only their src/features/<domain>/ files.
 */
export function ScreenFrame({
  path,
  title,
  description,
  actions,
  children,
}: {
  /** Registry path of the list screen, e.g. "/bookings". Detail screens pass the same base path. */
  path: string;
  title?: string;
  description?: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const route = ADMIN_ROUTES.find((r) => r.path === path);
  return (
    <>
      <PageHeader
        title={title ?? route?.title ?? "Screen"}
        description={description ?? route?.description}
        icon={route?.icon}
        actions={actions}
      />
      <FeatureBoundary>
        {children ?? (
          <EmptyState
            icon={route?.icon ?? "inbox"}
            title="This screen is not available yet"
            description="Its data views are still being built. Navigation and permissions are already in place."
          />
        )}
      </FeatureBoundary>
    </>
  );
}
