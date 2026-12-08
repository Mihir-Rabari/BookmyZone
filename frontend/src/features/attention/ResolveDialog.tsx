"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { ActionError } from "@/features/bookings/action-error";
import { useBookingQueries } from "@/features/bookings/hooks";
import { isoToZonedLocal, zonedLocalToIso } from "@/features/bookings/time";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import type { AttentionAction, AttentionCase } from "@/lib/api/schemas";
import { useBooking, useVenueMutation } from "@/lib/query/hooks";

const schema = z.object({
  action: z.enum(["correct_check_in", "shift", "wait", "cancel_refund", "no_show"], { message: "Choose how to resolve this case" }),
  reason: z.string().trim().min(3, "Enter a reason of at least 3 characters").max(500),
  arrival: z.string(),
  from: z.string(),
  to: z.string(),
  confirmed: z.boolean(),
});
type Values = z.infer<typeof schema>;

const LABELS: Record<AttentionAction, string> = {
  correct_check_in: "Correct actual check-in",
  shift: "Shift to a later time (full duration)",
  wait: "Wait for the customer",
  cancel_refund: "Cancel and refund",
  no_show: "Mark no-show (payment forfeited)",
};

export function ResolveDialog({ item, open, onOpenChange, initialAction }: { item: AttentionCase; open: boolean; onOpenChange: (o: boolean) => void; initialAction?: AttentionAction }) {
  const venue = useVenue();
  const { toast } = useToast();
  const booking = useBooking(item.bookingId ?? undefined);
  const { shiftSearch, cancelPreview } = useBookingQueries();
  const [slot, setSlot] = useState<string | null>(null);
  const [defaults] = useState(() => {
    const now = Date.now();
    const local = (ms: number) => isoToZonedLocal(new Date(ms).toISOString(), venue.timezone);
    return { arrival: local(now), from: local(now + 15 * 60_000), to: local(now + 24 * 3_600_000) };
  });
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      action: initialAction ?? ("" as AttentionAction),
      reason: "",
      ...defaults,
      confirmed: false,
    },
  });
  const action = useWatch({ control: form.control, name: "action" });
  const { errors } = form.formState;
  const resolve = useVenueMutation({
    intent: "attention.resolve",
    mutationFn: (c, v: { action: AttentionAction; reason: string; actionPayload?: Record<string, unknown> }) =>
      c.api.attention.resolve(c.venueId, item.id, v, { idempotencyKey: c.idempotencyKey, expectedVersion: item.version }),
  });
  const b = booking.data?.booking;
  const allowanceUsed = Boolean(b?.shiftUid) || item.shiftAllowanceRemaining <= 0;

  const submit = form.handleSubmit((v) => {
    let actionPayload: Record<string, unknown> | undefined;
    if (v.action === "correct_check_in") {
      const at = zonedLocalToIso(v.arrival, venue.timezone);
      if (!at) return form.setError("arrival", { message: "Enter a valid date and time" });
      actionPayload = { actualArrivalAt: at };
    }
    if (v.action === "shift") {
      if (!slot) return form.setError("from", { message: "Search and select a slot that fits the full duration" });
      if (!v.confirmed) return form.setError("confirmed", { message: "Confirm the shift to continue" });
      actionPayload = { startAt: slot };
    }
    resolve.mutate(
      { action: v.action, reason: v.reason, actionPayload },
      {
        onSuccess: (r) => {
          toast({ title: v.action === "wait" ? "Case kept open to wait" : "Case resolved", description: r.booking ? `Booking is now ${r.booking.state.replace(/_/g, " ")}` : undefined, tone: "success" });
          onOpenChange(false);
        },
      },
    );
  });

  const search = () => {
    const f = zonedLocalToIso(form.getValues("from"), venue.timezone);
    const t = zonedLocalToIso(form.getValues("to"), venue.timezone);
    if (!f || !t || !item.bookingId) return;
    setSlot(null);
    shiftSearch.mutate({ bookingId: item.bookingId, from: f, to: t });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Resolve attention case" description={`${item.customerName}${item.stationName ? ` on ${item.stationName}` : ""}. Every action is audited and needs a reason.`} className="max-h-[90vh] overflow-y-auto">
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Controller
            control={form.control}
            name="action"
            render={({ field }) => (
              <FormField label="Action" error={errors.action?.message} required>
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  placeholder="Choose an action"
                  options={(Object.keys(LABELS) as AttentionAction[]).map((a) => ({ value: a, label: LABELS[a], disabled: a === "shift" && allowanceUsed }))}
                />
              </FormField>
            )}
          />
          {allowanceUsed ? <p className="text-xs text-foreground-muted">The one allowed shift is already used{b?.shiftUid ? ` (shift ${b.shiftUid})` : ""}, so shifting is not offered.</p> : null}

          {action === "correct_check_in" ? (
            <FormField label="Actual arrival" error={errors.arrival?.message} help="The server checks that the station is still free for the full booked duration." required>
              <Input type="datetime-local" {...form.register("arrival")} />
            </FormField>
          ) : null}

          {action === "shift" ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-foreground-muted">Manual shift. Nothing is shifted or shortened automatically; the full {b?.durationMinutes ?? ""} minute duration moves and the quote stays unchanged.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Search from" error={errors.from?.message}>
                  <Input type="datetime-local" {...form.register("from")} />
                </FormField>
                <FormField label="Search until">
                  <Input type="datetime-local" {...form.register("to")} />
                </FormField>
              </div>
              <Button icon="search" variant="secondary" className="self-start" loading={shiftSearch.isPending} onClick={search}>
                Find available slots
              </Button>
              <ActionError error={shiftSearch.error} />
              {shiftSearch.data && shiftSearch.data.alternatives.length === 0 ? <p role="status" className="text-sm">No slot fits the full duration in this range.</p> : null}
              {shiftSearch.data?.alternatives.length ? (
                <fieldset className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                  <legend className="mb-1 text-sm font-medium">Available slots</legend>
                  {shiftSearch.data.alternatives.map((a) => (
                    <label key={a.startAt} className="flex items-center gap-2 rounded-md border p-2 text-sm has-[:checked]:border-primary">
                      <input type="radio" name="attention-slot" disabled={a.availability !== "full"} checked={slot === a.startAt} onChange={() => setSlot(a.startAt)} />
                      {formatInstant(a.startAt, venue.timezone)}
                      <span className="ml-auto text-xs text-foreground-muted">{a.availability === "full" ? "Full duration" : "Partial only, cannot be selected"}</span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" {...form.register("confirmed")} />
                <span>I confirm shifting the full duration to the selected time. This uses the booking&apos;s one shift allowance.</span>
              </label>
              {errors.confirmed?.message ? <p role="alert" className="text-xs text-tone-danger-fg">{errors.confirmed.message}</p> : null}
            </div>
          ) : null}

          {action === "cancel_refund" && item.bookingId ? (
            <div className="flex flex-col gap-2">
              <Button icon="refunds"
                variant="secondary"
                className="self-start"
                loading={cancelPreview.isPending}
                onClick={() => form.getValues("reason").trim().length >= 3 ? cancelPreview.mutate({ bookingId: item.bookingId!, reason: form.getValues("reason").trim() }) : form.setError("reason", { message: "Enter a reason first to preview the refund" })}
              >
                Preview refund
              </Button>
              <ActionError error={cancelPreview.error} />
              {cancelPreview.data ? (
                <p className="text-sm" role="status">
                  Refund {formatMoney(cancelPreview.data.refund)}, fee {formatMoney(cancelPreview.data.fee)}.
                </p>
              ) : null}
            </div>
          ) : null}
          {action === "no_show" ? <p className="text-sm text-foreground-muted">The payment is forfeited and the allocation stays released.</p> : null}

          <FormField label="Reason" error={errors.reason?.message} required>
            <Textarea rows={3} {...form.register("reason")} />
          </FormField>
          <ActionError error={resolve.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button icon="confirm" type="submit" loading={resolve.isPending} variant={action === "no_show" || action === "cancel_refund" ? "destructive" : "primary"}>
              Resolve case
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
