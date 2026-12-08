"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ActionError } from "@/features/bookings/action-error";
import { isoToZonedLocal, zonedLocalToIso } from "@/features/bookings/time";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useVenue } from "@/lib/auth/session";
import type { SessionRecord } from "@/lib/api/schemas";
import { useVenueMutation } from "@/lib/query/hooks";
import { SettleDialog } from "@/features/bar/BarDialogs";
import { useBarTab } from "@/features/bar/hooks";
import { formatMoney } from "@/lib/formatting";

const schema = z.object({ end: z.string().min(1, "Choose the actual end time") });

/** Completes a live session. The actual time is stored separately from the booked time; no overtime is charged. */
export function CompleteSessionDialog({
  session,
  open,
  onOpenChange,
}: {
  session: Pick<SessionRecord, "id" | "version" | "startedAt" | "stationName" | "customerName" | "reservedMinutes" | "bookingId">;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const venue = useVenue();
  const { toast } = useToast();
  const bar = useBarTab(session.bookingId, open);
  const [settling, setSettling] = useState(false);
  const barDue = bar.data && BigInt(bar.data.due.amountMinor) > 0n ? bar.data : null;
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { end: isoToZonedLocal(new Date().toISOString(), venue.timezone) } });
  const complete = useVenueMutation({
    intent: "session.complete",
    mutationFn: (c, v: { actualEndAt: string }) =>
      c.api.sessions.complete(c.venueId, session.id, { actualEndAt: v.actualEndAt }, { idempotencyKey: c.idempotencyKey, expectedVersion: session.version }),
  });
  const submit = form.handleSubmit((v) => {
    const actualEndAt = zonedLocalToIso(v.end, venue.timezone);
    if (!actualEndAt) return form.setError("end", { message: "Enter a valid date and time" });
    // The input has minute resolution but the session start has seconds: an end typed in the minute the session
    // started in is not "before" it. It is sent as the start so the server sees a valid, zero length interval.
    const endMs = new Date(actualEndAt).getTime();
    const startedAt = session.startedAt;
    const startMs = startedAt ? new Date(startedAt).getTime() : null;
    if (startMs !== null && Math.floor(endMs / 60_000) < Math.floor(startMs / 60_000)) return form.setError("end", { message: "The end cannot be before the session start" });
    complete.mutate(
      { actualEndAt: startedAt && startMs !== null && endMs < startMs ? startedAt : actualEndAt },
      {
        onSuccess: (r) => {
          toast({ title: "Session completed", description: r.ledgerOutcome, tone: "success" });
          onOpenChange(false);
        },
      },
    );
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Complete session"
        description={`${session.customerName} on ${session.stationName}. Reserved ${session.reservedMinutes} minutes. Time played beyond the booking is not charged; book extra time separately.`}
      >
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <FormField label="Actual end" error={form.formState.errors.end?.message} required>
            <Input type="datetime-local" {...form.register("end")} />
          </FormField>
          {barDue ? (
            <div role="status" className="flex flex-col gap-2 rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg" data-testid="bar-due">
              <p>The bar tab has {formatMoney(barDue.due)} due. It must be paid before the session can end.</p>
              <Button icon="collect" type="button" size="sm" className="self-start" onClick={() => setSettling(true)}>Mark bar tab paid</Button>
            </div>
          ) : null}
          <ActionError error={complete.error} />
          <DialogFooter>
            <Button icon="play" variant="secondary" onClick={() => onOpenChange(false)}>
              Keep running
            </Button>
            <Button icon="complete" type="submit" loading={complete.isPending} disabled={Boolean(barDue)}>
              Complete session
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {settling && barDue ? <SettleDialog bookingId={session.bookingId} tab={barDue} onClose={() => setSettling(false)} /> : null}
    </Dialog>
  );
}
