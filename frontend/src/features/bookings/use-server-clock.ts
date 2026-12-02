"use client";

import { useEffect, useState } from "react";

/**
 * Ticking clock anchored to a server timestamp. `serverNow` is the server's instant when the
 * data was fetched (`dataUpdatedAt` on the device). Between fetches the elapsed device time is
 * added, so a wrong device clock offset never shifts the timers.
 */
export function useServerClock(serverNow: string | undefined, dataUpdatedAt: number, intervalMs = 1000): number | null {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const tick = () => setElapsed(Math.max(0, Date.now() - dataUpdatedAt));
    tick();
    const t = setInterval(tick, intervalMs);
    return () => clearInterval(t);
  }, [dataUpdatedAt, intervalMs]);
  if (!serverNow) return null;
  return new Date(serverNow).getTime() + elapsed;
}
