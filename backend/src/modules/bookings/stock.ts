export interface StockAllocation {
  startAt: Date;
  endAt: Date;
  qty: number;
}

/**
 * Peak simultaneous units in use at any instant within [start,end), given allocations (half-open intervals).
 * Used under a row lock on the accessory so the whole interval, not just the start instant, is checked.
 */
export function peakUsage(allocs: StockAllocation[], start: Date, end: Date): number {
  const s = start.getTime();
  const e = end.getTime();
  const events: [number, number][] = [];
  for (const a of allocs) {
    const as = Math.max(a.startAt.getTime(), s);
    const ae = Math.min(a.endAt.getTime(), e);
    if (ae <= as) continue;
    events.push([as, a.qty], [ae, -a.qty]);
  }
  // At identical instants process releases before acquisitions (half-open intervals).
  events.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let cur = 0;
  let peak = 0;
  for (const [, d] of events) {
    cur += d;
    if (cur > peak) peak = cur;
  }
  return peak;
}
