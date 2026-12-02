import type { Booking } from "@/lib/api/schemas";

/** Active bookings on a station that overlap a maintenance interval. */
export function maintenanceConflicts(stationId: string | undefined, startIso: string, endIso: string, bookings: readonly Booking[]): Booking[] {
  if (!stationId) return [];
  const s = new Date(startIso).getTime();
  const e = new Date(endIso).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return [];
  return bookings.filter((b) => b.stationId === stationId && new Date(b.currentStartAt).getTime() < e && new Date(b.currentEndAt).getTime() > s);
}
