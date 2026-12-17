import type { ReactNode } from "react";
import { Icon, type IconName } from "@/design-system/icons";
import { ApiError } from "@/lib/api/errors";
import { describeError } from "@/lib/api/error-messages";
import { Button } from "./button";
import { cn } from "@/lib/utils";
import { SkeletonRows } from "./skeleton";

/**
 * Nothing-to-show state: a tinted icon tile, a title, one line of guidance and an optional action.
 * Say what the screen is for and what to do next ("No bookings match these filters. Change the filters or create a booking.").
 * `compact` is for inside a SectionCard or a table body.
 */
export function EmptyState({
  icon = "inbox",
  title,
  description,
  action,
  compact,
}: {
  icon?: IconName;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      data-state="empty"
      className={cn(
        "flex flex-col items-center gap-2 rounded-lg border border-dashed bg-surface/40 text-center",
        compact ? "px-6 py-8" : "px-6 py-14",
      )}
    >
      <span className="mb-1 inline-flex size-14 items-center justify-center rounded-2xl border border-tone-accent-border bg-primary-subtle text-primary-text">
        <Icon name={icon} size="metric" />
      </span>
      <h2 className="text-section-title">{title}</h2>
      {description ? <p className="max-w-md text-body text-foreground-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  error,
  title,
  onRetry,
}: {
  error?: unknown;
  title?: string;
  onRetry?: () => void;
}) {
  const info = describeError(error);
  return (
    <div
      role="alert"
      data-state="error"
      className="flex flex-col items-center gap-3 rounded-lg border border-tone-danger-border bg-tone-danger-bg p-8 text-center text-tone-danger-fg"
    >
      <Icon name="error" size="empty" />
      <h2 className="text-section-title">{title ?? info.title}</h2>
      <p className="max-w-md text-sm">{info.message}</p>
      {error instanceof ApiError && error.correlationId ? (
        <p className="text-xs">Reference: {error.correlationId}</p>
      ) : null}
      {onRetry && info.retryable ? (
        <Button icon="refresh" variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function ForbiddenState() {
  return (
    <div role="alert" data-state="forbidden" className="flex flex-col items-center gap-3 rounded-lg border p-10 text-center">
      <Icon name="lock" size="empty" />
      <h2 className="text-section-title">You do not have access to this screen</h2>
      <p className="max-w-md text-body text-foreground-muted">
        Ask a venue owner to grant the required permission. The server enforces access on every request.
      </p>
    </div>
  );
}

/** Loading placeholder (role=status for assistive tech). Rows mimic a table; pass cols to match the real one. */
export function LoadingState({ label = "Loading", rows = 6, cols = 5 }: { label?: string; rows?: number; cols?: number }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" data-state="loading">
      <span className="sr-only">{label}</span>
      <SkeletonRows rows={rows} cols={cols} />
    </div>
  );
}
