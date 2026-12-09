"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney, formatMoneyOrNone } from "@/lib/formatting";
import type { Booking } from "@/lib/api/schemas";
import { ActionError } from "./action-error";
import { ConfirmPaymentDialog } from "./ConfirmPaymentDialog";
import { useBookingMutations, useBookingQueries } from "./hooks";
import { isoToZonedLocal, zonedLocalToIso } from "./time";

interface DialogProps {
  booking: Booking;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after the server confirmed the change. */
  onDone?: () => void;
}

const localDateTime = z.string().min(1, "Choose a date and time");

// ---------------------------------------------------------------- check-in / adjust arrival
const arrivalSchema = z.object({ arrival: localDateTime, reason: z.string().max(500), code: z.string().max(10) });

export function CheckInDialog({ booking, open, onOpenChange, onDone }: DialogProps) {
  const venue = useVenue();
  const { toast } = useToast();
  const { checkIn, adjustArrival } = useBookingMutations();
  const released = booking.state === "released_attention";
  const mutation = released ? adjustArrival : checkIn;
  const form = useForm({
    resolver: zodResolver(arrivalSchema),
    defaultValues: { arrival: isoToZonedLocal(new Date().toISOString(), venue.timezone), reason: "", code: "" },
  });
  const { errors } = form.formState;
  const needsCode = Boolean(booking.requiresCheckinCode) && !released;
  // Starting before the booked start moves the booking to [now, now + duration]; the server needs the station free for that window.
  const [openedAt] = useState(() => new Date());
  const early = !released && openedAt.getTime() < new Date(booking.currentStartAt).getTime();
  const earlyEnd = new Date(openedAt.getTime() + booking.durationMinutes * 60_000);
  const clock = (d: Date | string) => formatInstant(typeof d === "string" ? d : d.toISOString(), venue.timezone, { timeStyle: "short" });

  const submit = form.handleSubmit((v) => {
    if (needsCode && !/^\d{6}$/.test(v.code.trim())) return form.setError("code", { message: "Ask the customer for the 6 digit code shown in their BookMyZone app" });
    const actualArrivalAt = zonedLocalToIso(v.arrival, venue.timezone);
    if (!actualArrivalAt) return form.setError("arrival", { message: "Enter a valid date and time" });
    if (released && v.reason.trim().length < 3) return form.setError("reason", { message: "A reason of at least 3 characters is required to correct a missed check-in" });
    mutation.mutate(
      { booking, actualArrivalAt, reason: v.reason.trim(), ...(needsCode ? { code: v.code.trim() } : {}) },
      {
        onSuccess: () => {
          toast({ title: released ? "Arrival corrected" : "Checked in", description: `${booking.customerName} on ${booking.stationName}`, tone: "success" });
          onOpenChange(false);
          onDone?.();
        },
      },
    );
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={released ? "Correct actual arrival" : "Check in"}
        description={
          released
            ? "The allocation was released after the arrival grace period. The server revalidates that the station is still free for the full booked duration; the quote does not change."
            : `Record the arrival of ${booking.customerName}. The session timer starts from this time.`
        }
      >
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          {needsCode ? (
            <FormField label="Customer code" error={errors.code?.message} help="Ask the customer for the 6 digit code shown in their BookMyZone app." required>
              <Input autoFocus inputMode="numeric" autoComplete="off" maxLength={6} {...form.register("code")} />
            </FormField>
          ) : null}
          {early ? (
            <p role="note" className="rounded-md border bg-muted p-3 text-sm">
              This booking starts at {clock(booking.currentStartAt)}. Starting now moves it to {clock(openedAt)} to {clock(earlyEnd)} ({booking.durationMinutes} min). Needs the station free until then.
            </p>
          ) : null}
          <FormField label="Actual arrival" error={errors.arrival?.message} required>
            <Input type="datetime-local" {...form.register("arrival")} />
          </FormField>
          <FormField label={released ? "Reason" : "Note (optional)"} error={errors.reason?.message} required={released}>
            <Textarea rows={3} {...form.register("reason")} />
          </FormField>
          <ActionError error={mutation.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button icon={released ? "clock" : "checkIn"} type="submit" loading={mutation.isPending}>
              {released ? "Correct arrival" : "Check in"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- shift
const rangeSchema = z
  .object({ from: localDateTime, to: localDateTime })
  .refine((v) => v.to > v.from, { path: ["to"], message: "The end must be after the start" });

interface ShiftDialogProps extends DialogProps {
  /** Pre-select a target start (drag and drop or keyboard move). ISO instant. */
  initialStartAt?: string;
}

/**
 * Full-duration manual shift. Search lists later slots; only slots that fit the whole original
 * duration can be chosen. Choosing a slot opens an explicit confirmation that needs a reason.
 */
export function ShiftDialog({ booking, open, onOpenChange, onDone, initialStartAt }: ShiftDialogProps) {
  const venue = useVenue();
  const { toast } = useToast();
  const { shift } = useBookingMutations();
  const { shiftSearch } = useBookingQueries();
  const [selected, setSelected] = useState<string | null>(initialStartAt ?? null);
  const [confirming, setConfirming] = useState(false);
  const allowanceUsed = Boolean(booking.shiftUid);
  const from = initialStartAt ?? booking.currentStartAt;
  const form = useForm({
    resolver: zodResolver(rangeSchema),
    defaultValues: {
      from: isoToZonedLocal(from, venue.timezone),
      to: isoToZonedLocal(new Date(new Date(from).getTime() + 24 * 3_600_000).toISOString(), venue.timezone),
    },
  });
  const { errors } = form.formState;
  const search = form.handleSubmit((v) => {
    const f = zonedLocalToIso(v.from, venue.timezone);
    const t = zonedLocalToIso(v.to, venue.timezone);
    if (!f || !t) return;
    setSelected(null);
    shiftSearch.mutate({ bookingId: booking.id, from: f, to: t });
  });
  const alternatives = shiftSearch.data?.alternatives ?? [];
  const fmt = (iso: string) => formatInstant(iso, venue.timezone);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          title="Shift booking"
          description={`The full ${booking.durationMinutes} minute duration moves to a new start. The quote and payment do not change and no overtime is added. One shift is allowed per booking.`}
          className="max-h-[90vh] overflow-y-auto"
        >
          {allowanceUsed ? (
            <p role="alert" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">
              The one allowed shift was already used (shift {booking.shiftUid}). Cancel, mark no-show or wait instead.
            </p>
          ) : null}
          <form onSubmit={search} noValidate className="grid gap-3 sm:grid-cols-2">
            <FormField label="Search from" error={errors.from?.message} required>
              <Input type="datetime-local" {...form.register("from")} />
            </FormField>
            <FormField label="Search until" error={errors.to?.message} required>
              <Input type="datetime-local" {...form.register("to")} />
            </FormField>
            <div className="sm:col-span-2">
              <Button icon="search" type="submit" variant="secondary" loading={shiftSearch.isPending} disabled={allowanceUsed}>
                Find available slots
              </Button>
            </div>
          </form>
          <ActionError error={shiftSearch.error} />
          {shiftSearch.data && alternatives.length === 0 ? (
            <p className="text-sm text-foreground-muted" role="status">
              No slot fits the full {shiftSearch.data.originalDurationMinutes} minutes in this range. Try a wider range.
            </p>
          ) : null}
          {alternatives.length > 0 ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">Available slots</legend>
              <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                {alternatives.map((a) => {
                  const full = a.availability === "full";
                  return (
                    <li key={a.startAt}>
                      <label className="flex items-center gap-2 rounded-md border p-2 text-sm has-[:checked]:border-primary">
                        <input
                          type="radio"
                          name="shift-slot"
                          value={a.startAt}
                          disabled={!full}
                          checked={selected === a.startAt}
                          onChange={() => setSelected(a.startAt)}
                        />
                        <span>
                          {fmt(a.startAt)} to {formatInstant(a.endAt, venue.timezone, { timeStyle: "short" })}
                        </span>
                        <span className="ml-auto text-xs text-foreground-muted">
                          {full ? "Full duration" : `Partial only (${a.availableMinutes} min). Cannot be selected.`}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ) : null}
          {initialStartAt && !shiftSearch.data ? (
            <p className="text-sm" role="status">
              Requested start: <strong>{fmt(initialStartAt)}</strong>. Review and confirm below, or search other slots.
            </p>
          ) : null}
          <ActionError error={shift.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button icon="shift" disabled={!selected || allowanceUsed} onClick={() => setConfirming(true)}>
              Review shift
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Confirm shift"
        description={
          selected
            ? `Move ${booking.customerName} on ${booking.stationName} from ${fmt(booking.currentStartAt)} to ${fmt(selected)} for the full ${booking.durationMinutes} minutes. This uses the booking's one shift allowance and creates a shift UID.`
            : ""
        }
        confirmLabel="Shift booking" confirmIcon="shift"
        requireReason
        loading={shift.isPending}
        onConfirm={(reason) => {
          if (!selected) return;
          shift.mutate(
            { booking, startAt: selected, reason },
            {
              onSuccess: (r) => {
                setConfirming(false);
                onOpenChange(false);
                toast({ title: "Booking shifted", description: r.shiftUid ? `Shift UID ${r.shiftUid}` : undefined, tone: "success" });
                onDone?.();
              },
              onError: () => setConfirming(false),
            },
          );
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------- cancel
const cancelSchema = z.object({ reason: z.string().trim().min(3, "Enter a reason of at least 3 characters").max(500) });

export function CancelDialog({ booking, open, onOpenChange, onDone }: DialogProps) {
  const { toast } = useToast();
  const { cancel } = useBookingMutations();
  const { cancelPreview } = useBookingQueries();
  const form = useForm({ resolver: zodResolver(cancelSchema), defaultValues: { reason: "" } });
  const preview = cancelPreview.data;
  const { errors } = form.formState;
  const reasonText = useWatch({ control: form.control, name: "reason" });

  const runPreview = form.handleSubmit((v) => cancelPreview.mutate({ bookingId: booking.id, reason: v.reason }));
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) cancelPreview.reset();
        onOpenChange(o);
      }}
    >
      <DialogContent title="Cancel booking" description="Preview the refund and fee, then confirm. Nothing changes until you confirm.">
        <form onSubmit={runPreview} noValidate className="flex flex-col gap-4">
          <FormField label="Reason" error={errors.reason?.message} required>
            <Textarea rows={3} {...form.register("reason", { onChange: () => cancelPreview.reset() })} />
          </FormField>
          <div>
            <Button icon="refunds" type="submit" variant="secondary" loading={cancelPreview.isPending}>
              Preview refund
            </Button>
          </div>
        </form>
        <ActionError error={cancelPreview.error} />
        {preview ? (
          <dl className="grid grid-cols-2 gap-2 rounded-md border p-3 text-sm" aria-label="Cancellation preview">
            <dt className="text-foreground-muted">Refund</dt>
            <dd className="font-medium">{formatMoney(preview.refund)}</dd>
            <dt className="text-foreground-muted">Cancellation fee</dt>
            <dd className="font-medium">{formatMoney(preview.fee)}</dd>
            <dt className="text-foreground-muted">Reward impact</dt>
            <dd>{preview.rewardImpact ?? "None"}</dd>
          </dl>
        ) : null}
        <ActionError error={cancel.error} />
        <DialogFooter>
          <Button icon="chevronLeft" variant="secondary" onClick={() => onOpenChange(false)}>
            Keep booking
          </Button>
          <Button icon="close"
            variant="destructive"
            disabled={!preview}
            loading={cancel.isPending}
            onClick={() =>
              preview &&
              cancel.mutate(
                { booking, previewId: preview.previewId, reason: reasonText.trim() },
                {
                  onSuccess: (r) => {
                    toast({ title: "Booking cancelled", description: r.refund ? (r.refund.refunds.length > 1 ? `${r.refund.refunds.length} refunds, ${r.refund.status}` : `Refund ${r.refund.status}`) : "No payment to refund", tone: "success" });
                    onOpenChange(false);
                    onDone?.();
                  },
                },
              )
            }
          >
            Cancel booking
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- no-show
export function NoShowDialog({ booking, open, onOpenChange, onDone }: DialogProps) {
  const { toast } = useToast();
  const { noShow } = useBookingMutations();
  return (
    <>
      <ConfirmDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Mark as no-show"
        description={`${booking.customerName} did not arrive for ${booking.stationName}. The payment of ${formatMoneyOrNone(booking.total)} is forfeited and the allocation is released.`}
        confirmLabel="Mark no-show" confirmIcon="noShow"
        destructive
        requireReason
        loading={noShow.isPending}
        onConfirm={(reason) =>
          noShow.mutate(
            { booking, reason },
            {
              onSuccess: () => {
                toast({ title: "Marked as no-show", tone: "success" });
                onOpenChange(false);
                onDone?.();
              },
            },
          )
        }
      >
        <ActionError error={noShow.error} />
      </ConfirmDialog>
    </>
  );
}

// ---------------------------------------------------------------- action bar
type Which = "confirm_payment" | "check_in" | "adjust_arrival" | "shift" | "cancel" | "no_show" | null;

/** Buttons for the actions the server lists in `permittedActions`. */
export function BookingActions({ booking, size = "sm", onDone, initialShiftStartAt, onShiftClosed }: { booking: Booking; size?: "sm" | "md"; onDone?: () => void; initialShiftStartAt?: string; onShiftClosed?: () => void }) {
  const [which, setWhich] = useState<Which>(initialShiftStartAt ? "shift" : null);
  const can = (a: string) => booking.permittedActions.includes(a);
  const close = (o: boolean) => {
    if (!o) {
      if (which === "shift") onShiftClosed?.();
      setWhich(null);
    }
  };
  const common = { booking, onDone, onOpenChange: close };
  return (
    <div className="flex flex-wrap gap-2">
      {can("confirm_payment") ? <Button icon="confirm" size={size} onClick={() => setWhich("confirm_payment")}>Confirm payment</Button> : null}
      {can("check_in") ? <Button icon="checkIn" size={size} onClick={() => setWhich("check_in")}>Check in</Button> : null}
      {can("adjust_arrival") ? <Button icon="clock" size={size} onClick={() => setWhich("adjust_arrival")}>Correct arrival</Button> : null}
      {can("shift") ? <Button icon="shift" size={size} variant="secondary" onClick={() => setWhich("shift")}>Shift</Button> : null}
      {can("cancel") ? <Button icon="close" size={size} variant="secondary" onClick={() => setWhich("cancel")}>Cancel</Button> : null}
      {can("no_show") ? <Button icon="noShow" size={size} variant="destructive" onClick={() => setWhich("no_show")}>No-show</Button> : null}
      {which === "confirm_payment" ? <ConfirmPaymentDialog bookingId={booking.id} open onOpenChange={close} onDone={onDone} /> : null}
      {which === "check_in" || which === "adjust_arrival" ? <CheckInDialog {...common} open /> : null}
      {which === "shift" ? <ShiftDialog {...common} open initialStartAt={initialShiftStartAt} /> : null}
      {which === "cancel" ? <CancelDialog {...common} open /> : null}
      {which === "no_show" ? <NoShowDialog {...common} open /> : null}
    </div>
  );
}
