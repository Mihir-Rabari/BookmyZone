"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ApiError, describeError } from "@/lib/api";
import { useVenueId } from "@/lib/auth/session";
import { queryKeys } from "@/lib/query/keys";

/**
 * Inline explanation for a failed mutation. A 409 (stale version or lost race) offers a
 * refresh of the venue cache so the user sees the latest state before retrying; a 422
 * shows the catalog explanation of why the action is not allowed.
 */
export function ActionError({ error }: { error: unknown }) {
  const qc = useQueryClient();
  const venueId = useVenueId();
  if (!error) return null;
  const info = describeError(error);
  const barUnpaid = error instanceof ApiError && error.status === 409 && (error.details as { reason?: string } | undefined)?.reason === "bar_tab_unpaid";
  const conflict = error instanceof ApiError && error.status === 409;
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
      <p className="font-medium">{barUnpaid ? "Bar tab is unpaid" : info.title}</p>
      <p>{barUnpaid ? "The bar tab must be paid before the session can end. Mark the bar tab paid, then complete the session." : info.message}</p>
      {error instanceof ApiError && error.code === "STATION_CONFLICT" && error.message && error.message !== info.message ? <p>{error.message}</p> : null}
      {error instanceof ApiError && error.fieldErrors
        ? Object.entries(error.fieldErrors).map(([f, msgs]) => (
            <p key={f}>
              {f}: {msgs.join(" ")}
            </p>
          ))
        : null}
      {error instanceof ApiError && error.correlationId ? <p className="text-xs">Reference: {error.correlationId}</p> : null}
      {conflict ? (
        <Button icon="refresh" size="sm" variant="secondary" className="self-start" onClick={() => void qc.invalidateQueries({ queryKey: queryKeys.venue(venueId).all })}>
          Refresh latest data
        </Button>
      ) : null}
    </div>
  );
}
