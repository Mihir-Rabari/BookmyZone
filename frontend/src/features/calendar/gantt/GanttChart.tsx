"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { ShiftDialog } from "@/features/bookings/BookingActions";
import { addDays, zonedDateStartIso } from "@/features/bookings/time";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import type { Booking, CalendarEvent, Station } from "@/lib/api/schemas";
import { useBooking } from "@/lib/query/hooks";
import { cn } from "@/lib/utils";
import { EVENT_LABEL, EVENT_TONE, TONE_CLASS } from "../event-style";
import { movedStart, placeEvents } from "./layout";

const ZOOMS = [
  { value: "3", label: "Overview (60 px per hour)" },
  { value: "6", label: "Standard (120 px per hour)" },
  { value: "12", label: "Detailed (240 px per hour)" },
];
const LANE_H = 30;
const SNAP_MIN = 15;
const MOVABLE = new Set(["confirmed", "released_attention"]);

/** Loads the booking, then opens the validated shift flow with the requested start. */
function ShiftRequest({ bookingId, startAt, onClose }: { bookingId: string; startAt: string; onClose: () => void }) {
  const q = useBooking(bookingId);
  const [opened, setOpened] = useState<Booking | null>(null);
  if (q.isPending)
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent title="Shift booking" description="Loading the booking">
          <LoadingState label="Loading booking" rows={2} />
        </DialogContent>
      </Dialog>
    );
  if (q.error)
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent title="Shift booking">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </DialogContent>
      </Dialog>
    );
  // Decide once, on the booking as it was when the flow opened. A shift invalidates and refetches this query before the
  // dialog's success callback runs; the re-read no longer permits "shift", and re-deciding here unmounted the dialog mid-success
  // (the user saw "Cannot shift this booking" after a successful move). The server still validates the shift itself.
  if (!opened) setOpened(q.data.booking);
  const b = opened ?? q.data.booking;
  if (!b.permittedActions.includes("shift"))
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent title="Cannot shift this booking" description="The server does not allow a shift in the current state (for example the one shift allowance is used or the session started).">
          <DialogFooter>
            <Button onClick={onClose}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  return <ShiftDialog booking={b} open onOpenChange={(o) => !o && onClose()} initialStartAt={startAt} />;
}

export function GanttChart({
  date,
  events,
  stations,
  zoom,
  onZoom,
  onOpen,
}: {
  date: string;
  events: CalendarEvent[];
  stations: Station[];
  zoom: number;
  onZoom: (z: number) => void;
  onOpen: (eventId: string) => void;
}) {
  const venue = useVenue();
  const pxPerHour = zoom * 20;
  const dayStart = new Date(zonedDateStartIso(date, venue.timezone)).getTime();
  const dayEnd = new Date(zonedDateStartIso(addDays(date, 1), venue.timezone)).getTime();
  const hours = Math.round((dayEnd - dayStart) / 3_600_000);
  const width = hours * pxPerHour;
  const [drag, setDrag] = useState<{ id: string; dx: number } | null>(null);
  const [kb, setKb] = useState<{ id: string; minutes: number } | null>(null);
  const [request, setRequest] = useState<{ bookingId: string; startAt: string } | null>(null);
  const origin = useRef<{ x: number; moved: boolean } | null>(null);

  const bookingEvents = events.filter((e) => e.resourceId);
  if (stations.length === 0) return <EmptyState icon="stations" title="No stations to show" description="Add or unarchive stations to see the timeline." />;

  const startLabel = (iso: string) => formatInstant(iso, venue.timezone, { timeStyle: "short" });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex max-w-xs flex-col gap-1.5">
        <Label htmlFor="gantt-zoom">Zoom</Label>
        <Select id="gantt-zoom" value={String(zoom)} onValueChange={(v) => onZoom(Number(v))} options={ZOOMS} />
      </div>
      <p className="text-xs text-foreground-muted">
        Drag a confirmed booking sideways, or focus it and press Alt with the left or right arrow then Enter, to request a shift. Nothing changes until you review and confirm, and the server validates the move.
      </p>
      <div className="overflow-x-auto rounded-lg border" data-view="gantt" role="region" aria-label="Station timeline" tabIndex={0}>
        <div style={{ width: width + 160 }}>
          <div className="flex border-b bg-surface-muted text-xs">
            <div className="sticky left-0 z-10 w-40 shrink-0 bg-surface-muted p-2 font-medium">Station</div>
            <div className="relative" style={{ width, height: 28 }}>
              {Array.from({ length: hours }, (_, h) => (
                <span key={h} className="absolute top-1 border-l pl-1 tabular-nums" style={{ left: h * pxPerHour }}>
                  {formatInstant(new Date(dayStart + h * 3_600_000).toISOString(), venue.timezone, { hour: "2-digit", minute: "2-digit" })}
                </span>
              ))}
            </div>
          </div>
          {stations.map((s) => {
            const mine = bookingEvents.filter((e) => e.resourceId === s.id);
            const { placed, lanes } = placeEvents(mine, dayStart, dayEnd, pxPerHour);
            return (
              <div key={s.id} className="flex border-b last:border-b-0" role="row" aria-label={s.name}>
                <div className="sticky left-0 z-10 w-40 shrink-0 bg-surface p-2 text-sm font-medium">{s.name}</div>
                <div className="relative" style={{ width, height: lanes * LANE_H + 6 }}>
                  {Array.from({ length: hours }, (_, h) => (
                    <span key={h} className="absolute inset-y-0 border-l border-border/60" style={{ left: h * pxPerHour }} aria-hidden="true" />
                  ))}
                  {placed.map(({ ev, lane, left, width: w }) => {
                    const movable = ev.type === "booking" && MOVABLE.has(ev.status);
                    const dx = drag?.id === ev.id ? drag.dx : 0;
                    const kbMin = kb?.id === ev.id ? kb.minutes : 0;
                    const shiftPx = dx + (kbMin / 60) * pxPerHour;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        data-event-type={ev.type}
                        data-movable={movable || undefined}
                        className={cn("absolute truncate rounded-md border px-1.5 text-left text-xs", TONE_CLASS[EVENT_TONE[ev.type]], movable && "cursor-grab touch-none", shiftPx !== 0 && "ring-2 ring-primary")}
                        style={{ left: left + shiftPx, width: w, top: lane * LANE_H + 3, height: LANE_H - 4 }}
                        aria-label={`${EVENT_LABEL[ev.type]}: ${ev.title}, ${startLabel(ev.start)}, ${ev.status.replace(/_/g, " ")}${movable ? ". Alt plus arrow keys moves it by 15 minutes, Enter reviews the shift." : ""}`}
                        onPointerDown={(e) => {
                          if (!movable) return;
                          origin.current = { x: e.clientX, moved: false };
                          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                        }}
                        onPointerMove={(e) => {
                          if (!origin.current || !movable) return;
                          const d = e.clientX - origin.current.x;
                          if (Math.abs(d) > 4) origin.current.moved = true;
                          if (origin.current.moved) setDrag({ id: ev.id, dx: d });
                        }}
                        onPointerUp={() => {
                          const o = origin.current;
                          origin.current = null;
                          if (o?.moved && drag?.id === ev.id) {
                            const startAt = movedStart(ev.start, drag.dx, pxPerHour, SNAP_MIN);
                            setDrag(null);
                            if (startAt !== ev.start) setRequest({ bookingId: ev.entityId, startAt });
                            return;
                          }
                          setDrag(null);
                          onOpen(ev.id);
                        }}
                        onPointerCancel={() => {
                          origin.current = null;
                          setDrag(null);
                        }}
                        onKeyDown={(e) => {
                          if (!movable) return;
                          if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
                            e.preventDefault();
                            const step = e.key === "ArrowLeft" ? -SNAP_MIN : SNAP_MIN;
                            setKb({ id: ev.id, minutes: (kb?.id === ev.id ? kb.minutes : 0) + step });
                          } else if (e.key === "Enter" && kb?.id === ev.id && kb.minutes !== 0) {
                            e.preventDefault();
                            setRequest({ bookingId: ev.entityId, startAt: new Date(new Date(ev.start).getTime() + kb.minutes * 60_000).toISOString() });
                            setKb(null);
                          } else if (e.key === "Escape") setKb(null);
                        }}
                        onClick={(e) => {
                          // Keyboard activation (detail 0) opens the detail panel; pointer clicks are handled on pointer up.
                          if (e.detail === 0 && !(kb?.id === ev.id && kb.minutes !== 0)) onOpen(ev.id);
                        }}
                      >
                        {startLabel(ev.start)} {ev.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {kb ? (
        <p role="status" className="text-sm">
          Pending move of {kb.minutes > 0 ? "+" : ""}
          {kb.minutes} minutes. Press Enter on the booking to review, Escape to cancel.
        </p>
      ) : null}
      {request ? <ShiftRequest bookingId={request.bookingId} startAt={request.startAt} onClose={() => setRequest(null)} /> : null}
    </div>
  );
}
