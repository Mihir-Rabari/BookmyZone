import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { SelectModal } from "@/components/ui/SelectModal";
import { useToast } from "@/components/ui/Toast";
import { VenueDateTimePicker } from "@/components/ui/VenueDateTimePicker";
import { Icon } from "@/design-system/icons";
import { radius, useTheme } from "@/design-system/theme";
import { useBookingQueries } from "@/features/bookings/hooks";
import { isoToZonedLocal, zonedLocalToIso } from "@/features/bookings/time";
import type { AttentionAction, AttentionCase } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useBooking, useVenueMutation } from "@/lib/query/hooks";

type ModalAction = Exclude<AttentionAction, "dismiss">;
const LABELS: Record<ModalAction, string> = {
  correct_check_in: "Correct actual check-in",
  shift: "Shift to a later time (full duration)",
  wait: "Wait for the customer",
  cancel_refund: "Cancel and refund",
  no_show: "Mark no-show (payment forfeited)",
};

export function ResolveModal({
  item,
  visible,
  onClose,
}: {
  item: AttentionCase;
  visible: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const venue = useVenue();
  const { toast } = useToast();
  const booking = useBooking(item.bookingId ?? undefined);
  const { shiftSearch, cancelPreview } = useBookingQueries();

  const [action, setAction] = useState<ModalAction | "">("");
  const [reason, setReason] = useState("");
  const [arrival, setArrival] = useState(() => isoToZonedLocal(new Date().toISOString(), venue.timezone));
  const [from, setFrom] = useState(() =>
    isoToZonedLocal(new Date(Date.now() + 15 * 60_000).toISOString(), venue.timezone),
  );
  const [to, setTo] = useState(() =>
    isoToZonedLocal(new Date(Date.now() + 24 * 3_600_000).toISOString(), venue.timezone),
  );
  const [slot, setSlot] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const resolve = useVenueMutation({
    intent: "attention.resolve",
    mutationFn: (c, v: { action: AttentionAction; reason?: string; actionPayload?: Record<string, unknown> }) =>
      c.api.attention.resolve(c.venueId, item.id, v, {
        idempotencyKey: c.idempotencyKey,
        expectedVersion: item.version,
      }),
  });

  const b = booking.data?.booking;
  const allowanceUsed = Boolean(b?.shiftUid) || item.shiftAllowanceRemaining <= 0;

  const search = () => {
    const f = zonedLocalToIso(from, venue.timezone);
    const t = zonedLocalToIso(to, venue.timezone);
    if (!f || !t || !item.bookingId) return;
    setSlot(null);
    shiftSearch.mutate({ bookingId: item.bookingId, from: f, to: t });
  };

  const submit = () => {
    if (!action) {
      setErr("Choose how to resolve this case");
      return;
    }
    let actionPayload: Record<string, unknown> | undefined;
    if (action === "correct_check_in") {
      const at = zonedLocalToIso(arrival, venue.timezone);
      if (!at) {
        setErr("Enter a valid date and time");
        return;
      }
      actionPayload = { actualArrivalAt: at };
    }
    if (action === "shift") {
      if (!slot) {
        setErr("Search and select a slot that fits the full duration");
        return;
      }
      if (!confirmed) {
        setErr("Confirm the shift to continue");
        return;
      }
      actionPayload = { startAt: slot };
    }
    setErr(null);
    resolve.mutate(
      { action, reason: reason.trim() || undefined, actionPayload },
      {
        onSuccess: (r) => {
          toast({
            title: action === "wait" ? "Case kept open to wait" : "Case resolved",
            description: r.booking ? `Booking is now ${r.booking.state.replace(/_/g, " ")}` : undefined,
            tone: "success",
          });
          onClose();
        },
      },
    );
  };

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title="Resolve attention case"
      description={`${item.customerName}${item.stationName ? ` on ${item.stationName}` : ""}. Every action is audited; a reason is optional.`}
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Close" onPress={onClose} />
          <Button
            icon="confirm"
            variant={action === "no_show" || action === "cancel_refund" ? "destructive" : "primary"}
            label="Resolve case"
            loading={resolve.isPending}
            onPress={submit}
          />
        </View>
      }
    >
      <FormField label="Action" required>
        <SelectModal
          title="Choose an action"
          value={action}
          placeholder="Choose an action"
          onValueChange={(v) => {
            setAction(v as ModalAction);
            setErr(null);
          }}
          options={(Object.keys(LABELS) as ModalAction[]).map((a) => ({
            value: a,
            label: LABELS[a],
            disabled: a === "shift" && allowanceUsed,
          }))}
        />
      </FormField>

      {allowanceUsed ? (
        <Text style={[styles.hint, { color: theme.foregroundSubtle }]}>
          The one allowed shift is already used{b?.shiftUid ? ` (shift ${b.shiftUid})` : ""}, so shifting is not offered.
        </Text>
      ) : null}

      {action === "correct_check_in" ? (
        <FormField
          label="Actual arrival"
          help="The server checks that the station is still free for the full booked duration."
          required
        >
          <VenueDateTimePicker label="Actual arrival" value={arrival} onChange={setArrival} timeZone={venue.timezone} />
        </FormField>
      ) : null}

      {action === "shift" ? (
        <View style={styles.section}>
          <Text style={[styles.body, { color: theme.foregroundMuted }]}>
            Manual shift. The full {b?.durationMinutes ?? ""} minute duration moves and the quote stays unchanged.
          </Text>
          <FormField label="Search from">
            <VenueDateTimePicker label="Search from" value={from} onChange={setFrom} timeZone={venue.timezone} />
          </FormField>
          <FormField label="Search until">
            <VenueDateTimePicker label="Search until" value={to} onChange={setTo} timeZone={venue.timezone} />
          </FormField>
          <Button icon="search" variant="secondary" label="Find available slots" loading={shiftSearch.isPending} onPress={search} />
          <ActionError error={shiftSearch.error} />
          {shiftSearch.data && shiftSearch.data.alternatives.length === 0 ? (
            <Text style={[styles.body, { color: theme.foregroundMuted }]}>No slot fits the full duration in this range.</Text>
          ) : null}
          {shiftSearch.data?.alternatives.length ? (
            <View style={styles.slotList}>
              {shiftSearch.data.alternatives.map((a) => {
                const full = a.availability === "full";
                const picked = slot === a.startAt;
                return (
                  <Pressable
                    key={a.startAt}
                    disabled={!full}
                    onPress={() => setSlot(a.startAt)}
                    style={[
                      styles.slotItem,
                      {
                        borderColor: picked ? theme.primary : theme.border,
                        backgroundColor: picked ? theme.primarySubtle : theme.surfaceMuted,
                        opacity: full ? 1 : 0.5,
                      },
                    ]}
                  >
                    <Text style={[styles.slotText, { color: theme.foreground }]}>
                      {formatInstant(a.startAt, venue.timezone)}
                    </Text>
                    <Text style={[styles.hint, { color: theme.foregroundSubtle }]}>
                      {full ? "Full duration" : "Partial only, cannot be selected"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <Pressable onPress={() => setConfirmed((v) => !v)} style={styles.checkRow}>
            <View
              style={[
                styles.checkbox,
                {
                  borderColor: confirmed ? theme.primary : theme.borderStrong,
                  backgroundColor: confirmed ? theme.primary : "transparent",
                },
              ]}
            >
              {confirmed ? <Icon name="check" size={14} color={theme.primaryForeground} /> : null}
            </View>
            <Text style={[styles.checkLabel, { color: theme.foreground }]}>
              I confirm shifting the full duration to the selected time. This uses the booking&apos;s one shift allowance.
            </Text>
          </Pressable>
        </View>
      ) : null}

      {action === "cancel_refund" && item.bookingId ? (
        <View style={styles.section}>
          <Button
            icon="refunds"
            variant="secondary"
            label="Preview refund"
            loading={cancelPreview.isPending}
            onPress={() => cancelPreview.mutate({ bookingId: item.bookingId!, reason: reason.trim() })}
          />
          <ActionError error={cancelPreview.error} />
          {cancelPreview.data ? (
            <Text style={[styles.body, { color: theme.foreground }]}>
              Refund {formatMoney(cancelPreview.data.refund)}, fee {formatMoney(cancelPreview.data.fee)}.
            </Text>
          ) : null}
        </View>
      ) : null}

      {action === "no_show" ? (
        <Text style={[styles.body, { color: theme.foregroundMuted }]}>
          The payment is forfeited and the allocation stays released.
        </Text>
      ) : null}

      <FormField label="Reason (optional)">
        <Input multiline value={reason} onChangeText={setReason} maxLength={500} />
      </FormField>

      {err ? <Text style={[styles.errText, { color: theme.tones.danger.fg }]}>{err}</Text> : null}
      <ActionError error={resolve.error} />
    </AppModal>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10 },
  section: { gap: 10 },
  body: { fontSize: 13, lineHeight: 19 },
  hint: { fontSize: 12, lineHeight: 16 },
  slotList: { gap: 6 },
  slotItem: { borderRadius: radius.md, borderWidth: 1, padding: 12, gap: 2 },
  slotText: { fontSize: 14, fontWeight: "600" },
  checkRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 4 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  checkLabel: { flex: 1, fontSize: 13, lineHeight: 18 },
  errText: { fontSize: 13, fontWeight: "600" },
});
