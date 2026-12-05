import type { ReactNode } from "react";
import { Icon, type IconName } from "@/design-system/icons";
import { ApiError } from "@/lib/api/errors";
import { describeError } from "@/lib/api/error-messages";
import { Button } from "./button";
import { Skeleton } from "./skeleton";

export function EmptyState({
  icon = "inbox",
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div
      data-state="empty"
      className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-10 text-center"
    >
      <span className="text-foreground-subtle">
        <Icon name={icon} size="empty" />
      </span>
      <h2 className="text-base font-semibold">{title}</h2>
      {description ? <p className="max-w-md text-sm text-foreground-muted">{description}</p> : null}
      {action}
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
      <h2 className="text-base font-semibold">{title ?? info.title}</h2>
      <p className="max-w-md text-sm">{info.message}</p>
      {error instanceof ApiError && error.correlationId ? (
        <p className="text-xs">Reference: {error.correlationId}</p>
      ) : null}
      {onRetry && info.retryable ? (
        <Button variant="secondary" onClick={onRetry}>
          <Icon name="refresh" /> Try again
        </Button>
      ) : null}
    </div>
  );
}

export function ForbiddenState() {
  return (
    <div role="alert" data-state="forbidden" className="flex flex-col items-center gap-3 rounded-lg border p-10 text-center">
      <Icon name="lock" size="empty" />
      <h2 className="text-base font-semibold">You do not have access to this screen</h2>
      <p className="max-w-md text-sm text-foreground-muted">
        Ask a venue owner to grant the required permission. The server enforces access on every request.
      </p>
    </div>
  );
}

export function LoadingState({ label = "Loading", rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" data-state="loading" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}
