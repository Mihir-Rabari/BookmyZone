import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { FormField, Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { VenueDateTimePicker } from "@/components/ui/VenueDateTimePicker";
import { radius, useTheme } from "@/design-system/theme";
import type { Booking } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney, formatMoneyOrNone } from "@/lib/formatting";
import { useBookingMutations, useBookingQueries } from "./hooks";
import { isoToZonedLocal, zonedLocalToIso } from "./time";

interface ModalProps {
  booking: Booking;
  visible: boolean;
  onClose: () => void;
  onDone?: () => void;
}

export function CheckInModal({ booking, visible, onClose, onDone }: ModalProps) {
  const theme = useTheme();
  const venue = useVenue();
  const { toast } = useToast();
  const { checkIn, adjustArrival } = useBookingMutations();
  const released = booking.state === "released_attention";
  const mutation = released ? adjustArrival : checkIn;
  const needsCode = Boolean(booking.requiresCheckinCode) && !released;

  const [arrival, setArrival] = useState(() => isoToZonedLocal(new Date().toISOString(), venue.timezone));
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [codeErr, setCodeErr] = useState<string | null>(null);
  const [arrivalErr, setArrivalErr] = useState<string | null>(null);
  const [openedAt] = useState(() => new Date());

  const early = !released && openedAt.getTime() < new Date(booking.currentStartAt).getTime();
  const late = !released && openedAt.getTime() > new Date(booking.currentStartAt).getTime();
  const earlyEnd = new Date(openedAt.getTime() + booking.durationMinutes * 60_000);
  const clock = (d: Date | string) =>
    formatInstant(typeof d === "string" ? d : d.toISOString(), venue.timezone, { timeStyle: "short" });

  const submit = () => {
    setCodeErr(null);
    setArrivalErr(null);
    if (needsCode && !/^\d{6}$/.test(code.trim())) {
      setCodeErr("Ask the customer for the 6 digit code shown in their Book My Zone app");
      return;
    }
    const actualArrivalAt = zonedLocalToIso(arrival, venue.timezone);
    if (!actualArrivalAt) {
      setArrivalErr("Enter a valid date and time");
      return;
    }
    mutation.mutate(
      { booking, actualArrivalAt, reason: reason.trim(), ...(needsCode ? { code: code.trim() } : {}) },
      {
        onSuccess: (r) => {
          const lost = !released && "lostMinutes" in r ? (r.lostMinutes ?? 0) : 0;
          toast({
            title: released ? "Arrival corrected" : "Checked in",
            description:
              lost > 0
                ? `Next booking starts at ${clock(r.booking.currentEndAt)}, so this session ends at ${clock(r.booking.currentEndAt)} (${lost} min short).`
                : `${booking.customerName} on ${booking.stationName}`,
            tone: lost > 0 ? "warning" : "success",
          });
          onClose();
          onDone?.();
        },
      },
    );
  };

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title={released ? "Correct actual arrival" : "Check in"}
      description={
        released
          ? "The allocation was released after the arrival grace period. The server revalidates that the station is still free for the full booked duration; the quote does not change."
          : `Record the arrival of ${booking.customerName}. The session timer starts from this time.`
      }
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Close" onPress={onClose} />
          <Button
            icon={released ? "clock" : "checkIn"}
            label={released ? "Correct arrival" : "Check in"}
            loading={mutation.isPending}
            onPress={submit}
          />
        </View>
      }
    >
      {needsCode ? (
        <FormField
          label="Customer code"
          help="Ask the customer for the 6 digit code shown in their Book My Zone app."
          error={codeErr ?? undefined}
          required
        >
          <Input
            value={code}
            onChangeText={(t) => {
              setCode(t.replace(/\D/g, "").slice(0, 6));
              setCodeErr(null);
            }}
            keyboardType="number-pad"
            maxLength={6}
            autoFocus
            placeholder="123456"
          />
        </FormField>
      ) : null}

      {early ? (
        <View style={[styles.noteBox, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
          <Text style={[styles.noteText, { color: theme.foreground }]}>
            This booking starts at {clock(booking.currentStartAt)}. Starting now moves it to {clock(openedAt)} to{" "}
            {clock(earlyEnd)} ({booking.durationMinutes} min). Needs the station free until then.
          </Text>
        </View>
      ) : null}

      {late ? (
        <View style={[styles.noteBox, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
          <Text style={[styles.noteText, { color: theme.foreground }]}>
            Starting now runs the full {booking.durationMinutes} min: {clock(openedAt)} to {clock(earlyEnd)}. If another
            booking starts before then, the session ends at that time and you are told how many minutes were cut.
          </Text>
        </View>
      ) : null}

      <FormField label="Actual arrival" error={arrivalErr ?? undefined} required>
        <VenueDateTimePicker label="Actual arrival" value={arrival} onChange={setArrival} timeZone={venue.timezone} />
      </FormField>

      <FormField label={released ? "Reason (optional)" : "Note (optional)"}>
        <Input multiline value={reason} onChangeText={setReason} maxLength={500} />
      </FormField>

      <ActionError error={mutation.error} />
    </AppModal>
  );
}

export function ShiftModal({ booking, visible, onClose, onDone }: ModalProps) {
  const theme = useTheme();
  const venue = useVenue();
  const { toast } = useToast();
  const { shift } = useBookingMutations();
  const { shiftSearch } = useBookingQueries();
  const [selected, setSelected] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const allowanceUsed = Boolean(booking.shiftUid);
  const [from, setFrom] = useState(() => isoToZonedLocal(booking.currentStartAt, venue.timezone));
  const [to, setTo] = useState(() =>
    isoToZonedLocal(new Date(new Date(booking.currentStartAt).getTime() + 24 * 3_600_000).toISOString(), venue.timezone),
  );
  const [rangeErr, setRangeErr] = useState<string | null>(null);

  const search = () => {
    if (to <= from) {
      setRangeErr("The end must be after the start");
      return;
    }
    const f = zonedLocalToIso(from, venue.timezone);
    const t = zonedLocalToIso(to, venue.timezone);
    if (!f || !t) {
      setRangeErr("Enter valid dates");
      return;
    }
    setRangeErr(null);
    setSelected(null);
    shiftSearch.mutate({ bookingId: booking.id, from: f, to: t });
  };

  const alternatives = shiftSearch.data?.alternatives ?? [];
  const fmt = (iso: string) => formatInstant(iso, venue.timezone);

  return (
    <>
      <AppModal
        visible={visible && !confirming}
        onClose={onClose}
        title="Shift booking"
        description={`The full ${booking.durationMinutes} minute duration moves to a new start. The quote and payment do not change. One shift is allowed per booking.`}
        footer={
          <View style={styles.footer}>
            <Button icon="close" variant="secondary" label="Close" onPress={onClose} />
            <Button
              icon="shift"
              label="Review shift"
              disabled={!selected || allowanceUsed}
              onPress={() => setConfirming(true)}
            />
          </View>
        }
      >
        {allowanceUsed ? (
          <View
            style={[
              styles.noteBox,
              { backgroundColor: theme.tones.warning.bg, borderColor: theme.tones.warning.border + "66" },
            ]}
          >
            <Text style={[styles.noteText, { color: theme.tones.warning.fg }]}>
              The one allowed shift was already used (shift {booking.shiftUid}). Cancel, mark no-show or wait instead.
            </Text>
          </View>
        ) : null}

        <FormField label="Search from" required>
          <VenueDateTimePicker label="Search from" value={from} onChange={setFrom} timeZone={venue.timezone} />
        </FormField>
        <FormField label="Search until" error={rangeErr ?? undefined} required>
          <VenueDateTimePicker label="Search until" value={to} onChange={setTo} timeZone={venue.timezone} />
        </FormField>

        <Button
          icon="search"
          variant="secondary"
          label="Find available slots"
          loading={shiftSearch.isPending}
          disabled={allowanceUsed}
          onPress={search}
        />
        <ActionError error={shiftSearch.error} />

        {shiftSearch.data && alternatives.length === 0 ? (
          <Text style={[styles.noteText, { color: theme.foregroundMuted }]}>
            No slot fits the full {shiftSearch.data.originalDurationMinutes} minutes in this range. Try a wider range.
          </Text>
        ) : null}

        {alternatives.length > 0 ? (
          <View style={styles.slotList}>
            {alternatives.map((a) => {
              const full = a.availability === "full";
              const picked = selected === a.startAt;
              return (
                <Pressable
                  key={a.startAt}
                  disabled={!full}
                  onPress={() => setSelected(a.startAt)}
                  style={[
                    styles.slotItem,
                    {
                      borderColor: picked ? theme.primary : theme.border,
                      backgroundColor: picked ? theme.primarySubtle : theme.surfaceMuted,
                      opacity: full ? 1 : 0.5,
                    },
                  ]}
                >
                  <Text style={[styles.slotTitle, { color: theme.foreground }]}>
                    {fmt(a.startAt)} to {formatInstant(a.endAt, venue.timezone, { timeStyle: "short" })}
                  </Text>
                  <Text style={[styles.slotMeta, { color: theme.foregroundSubtle }]}>
                    {full ? "Full duration" : `Partial only (${a.availableMinutes} min). Cannot be selected.`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <ActionError error={shift.error} />
      </AppModal>

      <ConfirmModal
        visible={confirming}
        onClose={() => setConfirming(false)}
        title="Confirm shift"
        description={
          selected
            ? `Move ${booking.customerName} on ${booking.stationName} from ${fmt(booking.currentStartAt)} to ${fmt(selected)} for the full ${booking.durationMinutes} minutes. This uses the booking's one shift allowance.`
            : ""
        }
        confirmLabel="Shift booking"
        confirmIcon="shift"
        askReason
        loading={shift.isPending}
        onConfirm={(reason) => {
          if (!selected) return;
          shift.mutate(
            { booking, startAt: selected, reason },
            {
              onSuccess: (r) => {
                setConfirming(false);
                onClose();
                toast({
                  title: "Booking shifted",
                  description: r.shiftUid ? `Shift UID ${r.shiftUid}` : undefined,
                  tone: "success",
                });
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

export function CancelModal({ booking, visible, onClose, onDone }: ModalProps) {
  const theme = useTheme();
  const { toast } = useToast();
  const { cancel } = useBookingMutations();
  const { cancelPreview } = useBookingQueries();
  const [reason, setReason] = useState("");
  const preview = cancelPreview.data;

  return (
    <AppModal
      visible={visible}
      onClose={() => {
        cancelPreview.reset();
        onClose();
      }}
      title="Cancel booking"
      description="Preview the refund and fee, then confirm. Nothing changes until you confirm."
      footer={
        <View style={styles.footer}>
          <Button icon="chevronLeft" variant="secondary" label="Keep booking" onPress={onClose} />
          <Button
            icon="close"
            variant="destructive"
            label="Cancel booking"
            disabled={!preview}
            loading={cancel.isPending}
            onPress={() => {
              if (!preview) return;
              cancel.mutate(
                { booking, previewId: preview.previewId, reason: reason.trim() },
                {
                  onSuccess: (r) => {
                    toast({
                      title: "Booking cancelled",
                      description: r.refund
                        ? r.refund.refunds.length > 1
                          ? `${r.refund.refunds.length} refunds, ${r.refund.status}`
                          : `Refund ${r.refund.status}`
                        : "No payment to refund",
                      tone: "success",
                    });
                    onClose();
                    onDone?.();
                  },
                },
              );
            }}
          />
        </View>
      }
    >
      <FormField label="Reason (optional)">
        <Input
          multiline
          value={reason}
          onChangeText={(t) => {
            setReason(t);
            cancelPreview.reset();
          }}
          maxLength={500}
        />
      </FormField>

      <Button
        icon="refunds"
        variant="secondary"
        label="Preview refund"
        loading={cancelPreview.isPending}
        onPress={() => cancelPreview.mutate({ bookingId: booking.id, reason: reason.trim() })}
      />

      <ActionError error={cancelPreview.error} />

      {preview ? (
        <View style={[styles.noteBox, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, { color: theme.foregroundMuted }]}>Refund</Text>
            <Text style={[styles.kvVal, { color: theme.foreground }]}>{formatMoney(preview.refund)}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, { color: theme.foregroundMuted }]}>Cancellation fee</Text>
            <Text style={[styles.kvVal, { color: theme.foreground }]}>{formatMoney(preview.fee)}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, { color: theme.foregroundMuted }]}>Reward impact</Text>
            <Text style={[styles.kvVal, { color: theme.foreground }]}>{preview.rewardImpact ?? "None"}</Text>
          </View>
        </View>
      ) : null}

      <ActionError error={cancel.error} />
    </AppModal>
  );
}

export function NoShowModal({ booking, visible, onClose, onDone }: ModalProps) {
  const { toast } = useToast();
  const { noShow } = useBookingMutations();

  return (
    <ConfirmModal
      visible={visible}
      onClose={onClose}
      title="Mark as no-show"
      description={`${booking.customerName} did not arrive for ${booking.stationName}. The payment of ${formatMoneyOrNone(booking.total)} is forfeited and the allocation is released.`}
      confirmLabel="Mark no-show"
      confirmIcon="noShow"
      destructive
      askReason
      loading={noShow.isPending}
      onConfirm={(reason) =>
        noShow.mutate(
          { booking, reason },
          {
            onSuccess: () => {
              toast({ title: "Marked as no-show", tone: "success" });
              onClose();
              onDone?.();
            },
          },
        )
      }
    >
      <ActionError error={noShow.error} />
    </ConfirmModal>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10 },
  noteBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  noteText: { fontSize: 13, lineHeight: 19 },
  slotList: { gap: 8 },
  slotItem: { borderRadius: radius.md, borderWidth: 1, padding: 12, gap: 2 },
  slotTitle: { fontSize: 14, fontWeight: "600" },
  slotMeta: { fontSize: 12 },
  kvRow: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  kvKey: { fontSize: 13 },
  kvVal: { fontSize: 13, fontWeight: "600", flexShrink: 1, textAlign: "right", fontVariant: ["tabular-nums"] },
});
