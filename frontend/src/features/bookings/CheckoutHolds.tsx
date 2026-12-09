"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { HoldItem } from "@/lib/api/schemas";
import { useVenue, useVenueId } from "@/lib/auth/session";
import { formatInstant, formatMoneyOrNone, formatTimer } from "@/lib/formatting";
import { useApi } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";
import { useServerClock } from "./use-server-clock";

/** Seconds left on a hold, measured on the server's clock (never below zero). */
export function holdRemainingSeconds(expiresAt: string, serverNowMs: number): number {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - serverNowMs) / 1000));
}

/** Live countdown of one hold. Under a minute it turns into a warning; at zero the slot is free again. */
export function HoldRemaining({ expiresAt, serverNowMs }: { expiresAt: string; serverNowMs: number }) {
  const seconds = holdRemainingSeconds(expiresAt, serverNowMs);
  if (seconds === 0) return <span data-testid="hold-remaining" className="text-foreground-muted">Expired</span>;
  return (
    <span data-testid="hold-remaining" className={`tabular-nums font-medium ${seconds <= 60 ? "text-tone-warning-fg" : ""}`}>
      {formatTimer(seconds)} left
    </span>
  );
}

/**
 * Customers who reached checkout. Their station and slot are held until the timer ends; nobody else can book them meanwhile.
 * The timer runs on the server's `serverNow` of the read, so a wrong clock on this device cannot shift it.
 */
export function CheckoutHoldsList({ items, serverNow, dataUpdatedAt, timezone, onLapsed }: { items: HoldItem[]; serverNow: string | undefined; dataUpdatedAt: number; timezone: string; onLapsed?: () => void }) {
  const nowMs = useServerClock(serverNow, dataUpdatedAt);
  const live = nowMs === null ? items : items.filter((h) => holdRemainingSeconds(h.expiresAt, nowMs) > 0);
  const lapsed = nowMs !== null && live.length < items.length;
  useEffect(() => {
    if (lapsed) onLapsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lapsed]);
  if (live.length === 0) return <p className="text-sm text-foreground-muted">Nobody is in checkout right now.</p>;
  return (
    <ul aria-label="Checkout holds" className="flex flex-col divide-y">
      {live.map((h) => (
        <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span className="flex flex-col">
            <span className="font-medium">{h.customerName ?? "Customer"}</span>
            <span className="text-foreground-muted">
              {h.stationLabel ?? "Station"}
              {h.startAt ? `, ${formatInstant(h.startAt, timezone)}${h.endAt ? ` to ${formatInstant(h.endAt, timezone, { timeStyle: "short" })}` : ""}` : ""}
              {h.total ? `, ${formatMoneyOrNone(h.total)}` : ""}
            </span>
          </span>
          {nowMs === null ? null : <HoldRemaining expiresAt={h.expiresAt} serverNowMs={nowMs} />}
        </li>
      ))}
    </ul>
  );
}

/** The "In checkout" section of the Bookings page. */
export function CheckoutHolds() {
  const api = useApi();
  const venue = useVenue();
  const venueId = useVenueId();
  const q = useQuery({
    queryKey: queryKeys.venue(venueId).holds("checkout"),
    queryFn: ({ signal }) => api.bookings.holds(venueId, { kind: "checkout" }, { signal }),
    refetchInterval: 15_000,
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>In checkout</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-2 text-xs text-foreground-muted">These customers reached payment. Their slot is held for a few minutes and frees up if they do not finish.</p>
        {q.isPending ? <p className="text-sm text-foreground-muted">Loading checkout holds</p> : null}
        {q.error ? <p role="alert" className="text-sm text-tone-danger-fg">Could not load checkout holds.</p> : null}
        {q.data ? <CheckoutHoldsList items={q.data.items.filter((h) => h.kind === "checkout")} serverNow={q.data.serverNow} dataUpdatedAt={q.dataUpdatedAt} timezone={venue.timezone} onLapsed={() => void q.refetch()} /> : null}
      </CardContent>
    </Card>
  );
}
