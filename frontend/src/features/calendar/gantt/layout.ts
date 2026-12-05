import type { CalendarEvent } from "@/lib/api/schemas";

export interface Placed {
  ev: CalendarEvent;
  lane: number;
  left: number;
  width: number;
}

/** Greedy lane assignment so overlapping events in one station row do not hide each other. */
export function placeEvents(events: CalendarEvent[], dayStartMs: number, dayEndMs: number, pxPerHour: number): { placed: Placed[]; lanes: number } {
  const sorted = [...events].sort((a, b) => a.start.localeCompare(b.start));
  const laneEnds: number[] = [];
  const placed: Placed[] = [];
  for (const ev of sorted) {
    const s = Math.max(new Date(ev.start).getTime(), dayStartMs);
    const e = Math.min(Math.max(new Date(ev.end).getTime(), s + 15 * 60_000), dayEndMs);
    if (e <= s) continue;
    let lane = laneEnds.findIndex((end) => end <= s);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(e);
    } else laneEnds[lane] = e;
    placed.push({ ev, lane, left: ((s - dayStartMs) / 3_600_000) * pxPerHour, width: Math.max(((e - s) / 3_600_000) * pxPerHour, 24) });
  }
  return { placed, lanes: Math.max(1, laneEnds.length) };
}

/** Move by pixels, snapped to the grid, returning the new ISO start. */
export function movedStart(startIso: string, deltaPx: number, pxPerHour: number, snapMinutes = 15): string {
  const minutes = Math.round(((deltaPx / pxPerHour) * 60) / snapMinutes) * snapMinutes;
  return new Date(new Date(startIso).getTime() + minutes * 60_000).toISOString();
}
