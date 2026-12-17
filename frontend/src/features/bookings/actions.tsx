"use client";

import { useState, type ReactNode } from "react";
import type { IconName } from "@/design-system/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { CollectDueDialog } from "@/features/attention/CollectDueDialog";
import { NewOrderDialog } from "@/features/bar/BarDialogs";
import { ChangeGameDialog } from "@/features/sessions/ChangeGameDialog";
import { CompleteSessionDialog } from "@/features/sessions/CompleteSessionDialog";
import { ExtendSessionDialog } from "@/features/sessions/ExtendSessionDialog";
import type { Booking, SessionRecord } from "@/lib/api/schemas";
import { useSessions } from "@/lib/query/hooks";
import { CancelDialog, CheckInDialog, NoShowDialog, ShiftDialog } from "./BookingActions";
import { ConfirmPaymentDialog } from "./ConfirmPaymentDialog";

/**
 * The single place that maps a booking action the server permits (`permittedActions`) to the control and
 * dialog that performs it. The booking page, the calendar panel, the Sessions page and the Live Floor all
 * render from this registry, so a permitted action can never exist without a button, and a button can never
 * be built differently on two screens.
 */
export interface ActionContext {
  booking: Booking;
  /** The running session of the booking when the caller already has it (saves a lookup). */
  session?: SessionRecord | null;
  onDone?: () => void;
  close: (open: boolean) => void;
  initialShiftStartAt?: string;
}

export interface ActionDef {
  label: string;
  icon: IconName;
  variant: "primary" | "secondary" | "destructive";
  /** Left to right order of the buttons. */
  order: number;
  dialog: (ctx: ActionContext) => ReactNode;
}

/** The running session behind a booking: taken from the caller, or looked up from the live sessions. */
function CompleteSessionAction({ ctx, mode = "complete" }: { ctx: ActionContext; mode?: "complete" | "early" | "extend" | "change_game" }) {
  const lookup = useSessions({ state: "live", limit: 100 });
  const session = ctx.session ?? lookup.data?.items.find((s) => s.bookingId === ctx.booking.id) ?? null;
  if (session && mode === "extend") return <ExtendSessionDialog session={session} open onOpenChange={ctx.close} />;
  if (session && mode === "change_game") return <ChangeGameDialog session={session} booking={ctx.booking} open onOpenChange={ctx.close} />;
  if (session) return <CompleteSessionDialog session={session} open onOpenChange={ctx.close} early={mode === "early"} />;
  return (
    <Dialog open onOpenChange={ctx.close}>
      <DialogContent title={mode === "extend" ? "Extend session" : mode === "change_game" ? "Change game" : mode === "early" ? "End session early" : "Complete session"} description={`${ctx.booking.customerName} on ${ctx.booking.stationName}.`}>
        {lookup.isPending ? <LoadingState label="Finding the running session" rows={1} /> : lookup.error ? <ErrorState error={lookup.error} onRetry={() => void lookup.refetch()} /> : <p className="text-sm text-foreground-muted">No running session was found for this booking. It may already be completed.</p>}
        <DialogFooter>
          <Button icon="close" variant="secondary" onClick={() => ctx.close(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const ACTION_REGISTRY: Record<string, ActionDef> = {
  confirm_payment: { label: "Confirm payment", icon: "confirm", variant: "primary", order: 10, dialog: (c) => <ConfirmPaymentDialog bookingId={c.booking.id} open onOpenChange={c.close} onDone={c.onDone} /> },
  check_in: { label: "Check in", icon: "checkIn", variant: "primary", order: 20, dialog: (c) => <CheckInDialog booking={c.booking} open onOpenChange={c.close} onDone={c.onDone} /> },
  complete_session: { label: "Complete session", icon: "check", variant: "primary", order: 30, dialog: (c) => <CompleteSessionAction ctx={c} /> },
  extend_session: { label: "Extend", icon: "add", variant: "secondary", order: 32, dialog: (c) => <CompleteSessionAction ctx={c} mode="extend" /> },
  change_game: { label: "Change game", icon: "games", variant: "secondary", order: 33, dialog: (c) => <CompleteSessionAction ctx={c} mode="change_game" /> },
  end_early: { label: "End early", icon: "complete", variant: "secondary", order: 34, dialog: (c) => <CompleteSessionAction ctx={c} mode="early" /> },
  add_bar_order: { label: "Add bar order", icon: "add", variant: "secondary", order: 40, dialog: (c) => <NewOrderDialog bookingId={c.booking.id} onClose={() => c.close(false)} /> },
  collect_payment: { label: "Mark collected", icon: "payments", variant: "primary", order: 50, dialog: (c) => <CollectDueDialog item={c.booking} bookingId={c.booking.id} onOpenChange={c.close} /> },
  adjust_arrival: { label: "Correct arrival", icon: "clock", variant: "primary", order: 60, dialog: (c) => <CheckInDialog booking={c.booking} open onOpenChange={c.close} onDone={c.onDone} /> },
  shift: { label: "Shift", icon: "shift", variant: "secondary", order: 70, dialog: (c) => <ShiftDialog booking={c.booking} open onOpenChange={c.close} onDone={c.onDone} initialStartAt={c.initialShiftStartAt} /> },
  cancel: { label: "Cancel", icon: "close", variant: "secondary", order: 80, dialog: (c) => <CancelDialog booking={c.booking} open onOpenChange={c.close} onDone={c.onDone} /> },
  no_show: { label: "No-show", icon: "noShow", variant: "destructive", order: 90, dialog: (c) => <NoShowDialog booking={c.booking} open onOpenChange={c.close} onDone={c.onDone} /> },
};

/**
 * Server action names that are performed by another registry entry. Releasing a payment hold is cancelling
 * the unpaid booking; a recovery check-in after the allocation was released is the arrival correction.
 */
export const ACTION_ALIASES: Record<string, string> = { release_hold: "cancel", check_in_recovery: "adjust_arrival" };

export const KNOWN_ACTIONS = [...Object.keys(ACTION_REGISTRY), ...Object.keys(ACTION_ALIASES)];

/** The registry entries for a booking's permitted actions: known ones only, aliases folded in, in button order. */
export function resolveActions(permitted: readonly string[], opts: { only?: readonly string[]; exclude?: readonly string[] } = {}): string[] {
  const keys = new Set<string>();
  for (const a of permitted) {
    const key = ACTION_ALIASES[a] ?? a;
    if (!ACTION_REGISTRY[key]) continue;
    if (opts.only && !opts.only.includes(key)) continue;
    if (opts.exclude?.includes(key)) continue;
    keys.add(key);
  }
  return [...keys].sort((a, b) => ACTION_REGISTRY[a]!.order - ACTION_REGISTRY[b]!.order);
}

/** Buttons (and their dialogs) for the actions the server lists in `permittedActions`. */
export function BookingActions({
  booking,
  session,
  size = "sm",
  onDone,
  initialShiftStartAt,
  onShiftClosed,
  only,
  exclude,
  grid,
}: {
  /** Two equal-width columns of full-width buttons: for phone screens. */
  grid?: boolean;
  booking: Booking;
  session?: SessionRecord | null;
  size?: "sm" | "md";
  onDone?: () => void;
  initialShiftStartAt?: string;
  onShiftClosed?: () => void;
  /** Show just these actions (for a compact card). */
  only?: readonly string[];
  exclude?: readonly string[];
}) {
  const [which, setWhich] = useState<string | null>(initialShiftStartAt ? "shift" : null);
  const keys = resolveActions(booking.permittedActions, { only, exclude });
  const close = (open: boolean) => {
    if (open) return;
    if (which === "shift") onShiftClosed?.();
    setWhich(null);
  };
  const def = which ? ACTION_REGISTRY[which] : undefined;
  return (
    <div className={grid ? "grid grid-cols-2 gap-2" : "flex flex-wrap gap-2"}>
      {keys.map((k) => (
        <Button key={k} icon={ACTION_REGISTRY[k]!.icon} size={size} variant={ACTION_REGISTRY[k]!.variant} className={grid ? "w-full" : undefined} onClick={() => setWhich(k)}>
          {ACTION_REGISTRY[k]!.label}
        </Button>
      ))}
      {def ? def.dialog({ booking, session, onDone, close, initialShiftStartAt }) : null}
    </div>
  );
}
