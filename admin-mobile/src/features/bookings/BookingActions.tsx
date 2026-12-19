import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { AppModal } from "@/components/ui/AppModal";
import { Button, type ButtonVariant } from "@/components/ui/Button";
import { ErrorState, LoadingState } from "@/components/ui/States";
import type { IconName } from "@/design-system/icons";
import { useTheme } from "@/design-system/theme";
import { CollectDueModal } from "@/features/attention/CollectDueModal";
import { NewOrderModal } from "@/features/bar/BarModals";
import { ChangeGameModal } from "@/features/sessions/ChangeGameModal";
import { CompleteSessionModal } from "@/features/sessions/CompleteSessionModal";
import { ExtendSessionModal } from "@/features/sessions/ExtendSessionModal";
import type { Booking, SessionRecord } from "@/lib/api/schemas";
import { useSessions } from "@/lib/query/hooks";
import { CancelModal, CheckInModal, NoShowModal, ShiftModal } from "./BookingModals";
import { ConfirmPaymentModal } from "./ConfirmPaymentModal";

export interface ActionContext {
  booking: Booking;
  session?: SessionRecord | null;
  onDone?: () => void;
  close: () => void;
}

export interface ActionDef {
  label: string;
  icon: IconName;
  variant: ButtonVariant;
  order: number;
  modal: (ctx: ActionContext) => ReactNode;
}

function SessionActionResolver({
  ctx,
  mode = "complete",
}: {
  ctx: ActionContext;
  mode?: "complete" | "early" | "extend" | "change_game";
}) {
  const theme = useTheme();
  const lookup = useSessions({ state: "live", limit: 100 });
  const session = ctx.session ?? lookup.data?.items.find((s) => s.bookingId === ctx.booking.id) ?? null;

  if (session && mode === "extend") {
    return <ExtendSessionModal session={session} visible onClose={ctx.close} />;
  }
  if (session && mode === "change_game") {
    return <ChangeGameModal session={session} booking={ctx.booking} visible onClose={ctx.close} />;
  }
  if (session) {
    return <CompleteSessionModal session={session} visible onClose={ctx.close} early={mode === "early"} />;
  }

  return (
    <AppModal
      visible
      onClose={ctx.close}
      title={
        mode === "extend"
          ? "Extend session"
          : mode === "change_game"
            ? "Change game"
            : mode === "early"
              ? "End session early"
              : "Complete session"
      }
      description={`${ctx.booking.customerName} on ${ctx.booking.stationName}.`}
      footer={<Button icon="close" variant="secondary" label="Close" onPress={ctx.close} />}
    >
      {lookup.isPending ? (
        <LoadingState label="Finding the running session" />
      ) : lookup.error ? (
        <ErrorState error={lookup.error} onRetry={() => void lookup.refetch()} />
      ) : (
        <Text style={{ color: theme.foregroundMuted, fontSize: 14 }}>
          No running session was found for this booking. It may already be completed.
        </Text>
      )}
    </AppModal>
  );
}

export const ACTION_REGISTRY: Record<string, ActionDef> = {
  confirm_payment: {
    label: "Confirm payment",
    icon: "confirm",
    variant: "primary",
    order: 10,
    modal: (c) => <ConfirmPaymentModal bookingId={c.booking.id} visible onClose={c.close} onDone={c.onDone} />,
  },
  check_in: {
    label: "Check in",
    icon: "checkIn",
    variant: "primary",
    order: 20,
    modal: (c) => <CheckInModal booking={c.booking} visible onClose={c.close} onDone={c.onDone} />,
  },
  complete_session: {
    label: "Complete session",
    icon: "check",
    variant: "primary",
    order: 30,
    modal: (c) => <SessionActionResolver ctx={c} />,
  },
  extend_session: {
    label: "Extend",
    icon: "add",
    variant: "secondary",
    order: 32,
    modal: (c) => <SessionActionResolver ctx={c} mode="extend" />,
  },
  change_game: {
    label: "Change game",
    icon: "games",
    variant: "secondary",
    order: 33,
    modal: (c) => <SessionActionResolver ctx={c} mode="change_game" />,
  },
  end_early: {
    label: "End early",
    icon: "complete",
    variant: "secondary",
    order: 34,
    modal: (c) => <SessionActionResolver ctx={c} mode="early" />,
  },
  add_bar_order: {
    label: "Add bar order",
    icon: "add",
    variant: "secondary",
    order: 40,
    modal: (c) => <NewOrderModal bookingId={c.booking.id} visible onClose={c.close} />,
  },
  collect_payment: {
    label: "Mark collected",
    icon: "payments",
    variant: "primary",
    order: 50,
    modal: (c) => <CollectDueModal item={c.booking} bookingId={c.booking.id} visible onClose={c.close} />,
  },
  adjust_arrival: {
    label: "Correct arrival",
    icon: "clock",
    variant: "primary",
    order: 60,
    modal: (c) => <CheckInModal booking={c.booking} visible onClose={c.close} onDone={c.onDone} />,
  },
  shift: {
    label: "Shift",
    icon: "shift",
    variant: "secondary",
    order: 70,
    modal: (c) => <ShiftModal booking={c.booking} visible onClose={c.close} onDone={c.onDone} />,
  },
  cancel: {
    label: "Cancel",
    icon: "close",
    variant: "secondary",
    order: 80,
    modal: (c) => <CancelModal booking={c.booking} visible onClose={c.close} onDone={c.onDone} />,
  },
  no_show: {
    label: "No-show",
    icon: "noShow",
    variant: "destructive",
    order: 90,
    modal: (c) => <NoShowModal booking={c.booking} visible onClose={c.close} onDone={c.onDone} />,
  },
};

export const ACTION_ALIASES: Record<string, string> = {
  release_hold: "cancel",
  check_in_recovery: "adjust_arrival",
};

export function resolveActions(
  permitted: readonly string[],
  opts: { only?: readonly string[]; exclude?: readonly string[] } = {},
): string[] {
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

export function BookingActions({
  booking,
  session,
  onDone,
  only,
  exclude,
}: {
  booking: Booking;
  session?: SessionRecord | null;
  onDone?: () => void;
  only?: readonly string[];
  exclude?: readonly string[];
}) {
  const [which, setWhich] = useState<string | null>(null);
  const keys = resolveActions(booking.permittedActions, { only, exclude });
  if (keys.length === 0) return null;

  const def = which ? ACTION_REGISTRY[which] : undefined;

  return (
    <View style={styles.grid}>
      {keys.map((k) => {
        const action = ACTION_REGISTRY[k]!;
        return (
          <View key={k} style={styles.cell}>
            <Button
              icon={action.icon}
              variant={action.variant}
              label={action.label}
              fullWidth
              onPress={() => setWhich(k)}
            />
          </View>
        );
      })}
      {def ? def.modal({ booking, session, onDone, close: () => setWhich(null) }) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  cell: {
    width: "48%",
    flexGrow: 1,
  },
});
