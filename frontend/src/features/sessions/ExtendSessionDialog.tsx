"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActionError } from "@/features/bookings/action-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useVenue } from "@/lib/auth/session";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import type { SessionRecord } from "@/lib/api/schemas";
import { formatDuration, formatInstant, formatMoney } from "@/lib/formatting";

const PRESETS = [15, 30, 60] as const;

/**
 * Adds time to a running session. The price comes from the server (current tariff), and so does "free until": the station may be booked next,
 * held for another customer's checkout or closing. Nothing is charged until Extend is pressed.
 */
export function ExtendSessionDialog({
  session,
  open,
  onOpenChange,
}: {
  session: Pick<SessionRecord, "id" | "version" | "stationName" | "customerName">;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const venue = useVenue();
  const api = useApi();
  const { toast } = useToast();
  const [minutes, setMinutes] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const preview = useMutation({ mutationFn: (m: number | null) => api.sessions.extendPreview(venue.id, session.id, m === null ? {} : { minutes: m }) });
  const extend = useVenueMutation({
    intent: "session.extend",
    mutationFn: (c, v: { minutes: number }) =>
      c.api.sessions.extend(c.venueId, session.id, { minutes: v.minutes }, { idempotencyKey: c.idempotencyKey, expectedVersion: session.version }),
  });
  const { mutate: runPreview } = preview;
  useEffect(() => {
    if (open) runPreview(minutes);
  }, [open, minutes, runPreview]);

  const p = preview.data;
  const tz = venue.timezone;
  const pick = (m: number | null) => {
    extend.reset();
    setMinutes(m);
  };
  const fmt = (iso: string) => formatInstant(iso, tz, { timeStyle: "short" });
  const customValid = /^\d+$/.test(custom) && Number(custom) > 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Extend session"
        description={`${session.customerName} on ${session.stationName}. The extra time is priced at today's rate and added to the bill.`}
      >
        <div className="flex flex-col gap-4">
          {p ? (
            <p className="text-sm text-foreground-muted" data-testid="extend-limits">
              Ends at {fmt(p.currentEndAt)}.{" "}
              {p.freeUntil ? `Station free until ${fmt(p.freeUntil)} (up to ${formatDuration(p.maxMinutes)} more).` : `Nothing is booked after this session (up to ${formatDuration(p.maxMinutes)} more).`}
              {p.minMinutes > p.stepMinutes ? ` The session is past its end, so extend by at least ${formatDuration(p.minMinutes)}.` : ""}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Extra time">
            {PRESETS.map((m) => (
              <Button key={m} icon="add" size="sm" type="button" variant={minutes === m ? "primary" : "secondary"} aria-pressed={minutes === m} onClick={() => { setCustom(""); pick(m); }}>
                {m} min
              </Button>
            ))}
          </div>
          <FormField label="Custom minutes" help="In steps of 15 minutes">
            <Input
              inputMode="numeric"
              value={custom}
              onChange={(e) => {
                setCustom(e.target.value);
                pick(/^\d+$/.test(e.target.value) ? Number(e.target.value) : null);
              }}
            />
          </FormField>
          {custom && !customValid ? <p role="alert" className="text-sm text-danger-text">Enter a whole number of minutes.</p> : null}
          {p && minutes !== null ? (
            p.available && p.price ? (
              <div role="status" className="rounded-md border p-3 text-sm" data-testid="extend-price">
                Add {formatDuration(minutes)}: new end {p.newEndAt ? fmt(p.newEndAt) : ""}. <strong>{formatMoney(p.price)}</strong> will be added to the bill.
              </div>
            ) : (
              <div role="alert" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg" data-testid="extend-conflict">
                {p.conflict?.message ?? "This much time cannot be added."}
                {p.allowedMinutes.length ? ` Possible: ${p.allowedMinutes.map((m) => `${m} min`).join(", ")}.` : ""}
              </div>
            )
          ) : null}
          <ActionError error={preview.error ?? extend.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" type="button" onClick={() => onOpenChange(false)}>
              Not now
            </Button>
            <Button
              icon="add"
              type="button"
              loading={extend.isPending}
              disabled={minutes === null || !p?.available}
              onClick={() =>
                minutes !== null &&
                extend.mutate(
                  { minutes },
                  {
                    onSuccess: (r) => {
                      toast({ title: "Session extended", description: `Now ends at ${fmt(r.charge.newEndAt)}. ${formatMoney(r.charge.amount)} added.`, tone: "success" });
                      onOpenChange(false);
                    },
                  },
                )
              }
            >
              Extend
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
