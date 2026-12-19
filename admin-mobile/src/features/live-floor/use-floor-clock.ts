"use client";

import { useMemo, useSyncExternalStore } from "react";

/**
 * One shared 1 second ticker for the whole page. Any number of timers subscribe to it; the interval
 * only runs while at least one is mounted, so a screen with 30 stations still has a single interval.
 */
const listeners = new Set<() => void>();
let nowAtTick = 0;
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(fn: () => void) {
  listeners.add(fn);
  nowAtTick = Date.now();
  if (!timer) {
    timer = setInterval(() => {
      nowAtTick = Date.now();
      listeners.forEach((l) => l());
    }, 1000);
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}
const getSnapshot = () => nowAtTick;
const getServerSnapshot = () => 0;

/**
 * Server time in milliseconds, re-read every second. The offset between the server's clock and this device's
 * clock is worked out once per fetch (`serverAt` was the server's instant when the data was received at
 * `receivedAtMs`), so a wrong device clock never shifts a timer. Null until the first response.
 */
export function useFloorClock(serverAt: string | undefined, receivedAtMs: number): number | null {
  const now = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const offset = useMemo(() => (serverAt ? new Date(serverAt).getTime() - receivedAtMs : null), [serverAt, receivedAtMs]);
  if (offset === null || now === 0) return null;
  return now + offset;
}
