"use client";

import { useEffect, useState } from "react";
import { formatTimer } from "@/lib/formatting";

/**
 * Payment hold countdown. The deadline is the server's `expiresAt` timestamp. Expiry never
 * confirms anything: the parent decides what to show and must re-read the booking from the server.
 */
export function HoldCountdown({ expiresAt, onExpired, nowMs = () => Date.now() }: { expiresAt: string; onExpired?: () => void; nowMs?: () => number }) {
  const remaining = () => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - nowMs()) / 1000));
  const [seconds, setSeconds] = useState(remaining);
  useEffect(() => {
    const t = setInterval(() => setSeconds(remaining()), 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt]);
  useEffect(() => {
    if (seconds === 0) onExpired?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds === 0]);
  if (seconds === 0) {
    return (
      <p role="alert" data-testid="hold-expired" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
        The payment hold expired. The booking was not confirmed. Check availability and create a new booking.
      </p>
    );
  }
  return (
    <p data-testid="hold-countdown" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">
      Payment hold ends in <strong className="tabular-nums">{formatTimer(seconds)}</strong>. The booking is not confirmed until payment succeeds.
    </p>
  );
}
