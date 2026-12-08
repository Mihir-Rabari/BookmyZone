"use client";

import { useEffect, useRef, useState } from "react";
import { formatTimer } from "@/lib/formatting";

/**
 * Payment hold countdown. The deadline is the server's `expiresAt` timestamp. Expiry never
 * confirms anything: the parent decides what to show and must re-read the booking from the server.
 */
export function HoldCountdown({ expiresAt, onExpired, nowMs = () => Date.now() }: { expiresAt: string; onExpired?: () => void; nowMs?: () => number }) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - nowMs()) / 1000)));
  // The latest callbacks are read through refs so the timer restarts only when the deadline changes.
  const nowRef = useRef(nowMs);
  const expiredRef = useRef(onExpired);
  useEffect(() => {
    nowRef.current = nowMs;
    expiredRef.current = onExpired;
  });
  useEffect(() => {
    const left = () => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - nowRef.current()) / 1000));
    setSeconds(left());
    const t = setInterval(() => setSeconds(left()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  const expired = seconds === 0;
  useEffect(() => {
    if (expired) expiredRef.current?.();
  }, [expired]);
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
