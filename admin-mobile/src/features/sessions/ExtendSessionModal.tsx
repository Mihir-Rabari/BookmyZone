import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { radius, useTheme } from "@/design-system/theme";
import type { SessionRecord } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatDuration, formatInstant, formatMoney } from "@/lib/formatting";
import { useApi, useVenueMutation } from "@/lib/query/hooks";

const STEP = 30;
const PRESETS = [30, 60, 90, 120] as const;

export function ExtendSessionModal({
  session,
  visible,
  onClose,
}: {
  session: Pick<SessionRecord, "id" | "version" | "stationName" | "customerName">;
  visible: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const venue = useVenue();
  const api = useApi();
  const { toast } = useToast();
  const [minutes, setMinutes] = useState<number | null>(null);
  const [custom, setCustom] = useState("");

  const preview = useMutation({
    mutationFn: (m: number | null) =>
      api.sessions.extendPreview(venue.id, session.id, m === null ? {} : { minutes: m }),
  });
  const extend = useVenueMutation({
    intent: "session.extend",
    mutationFn: (c, v: { minutes: number }) =>
      c.api.sessions.extend(
        c.venueId,
        session.id,
        { minutes: v.minutes },
        { idempotencyKey: c.idempotencyKey, expectedVersion: session.version },
      ),
  });

  const { mutate: runPreview } = preview;
  useEffect(() => {
    if (visible) runPreview(minutes);
  }, [visible, minutes, runPreview]);

  const p = preview.data;
  const tz = venue.timezone;
  const pick = (m: number | null) => {
    extend.reset();
    setMinutes(m);
  };
  const fmt = (iso: string) => formatInstant(iso, tz, { timeStyle: "short" });
  const step = p?.stepMinutes ?? STEP;
  const customValid = /^\d+$/.test(custom) && Number(custom) >= step && Number(custom) % step === 0;

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title="Extend session"
      description={`${session.customerName} on ${session.stationName}. The extra time is priced at today's rate and added to the bill.`}
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Not now" onPress={onClose} />
          <Button
            icon="add"
            label="Extend"
            loading={extend.isPending}
            disabled={minutes === null || !p?.available}
            onPress={() => {
              if (minutes === null) return;
              extend.mutate(
                { minutes },
                {
                  onSuccess: (r) => {
                    toast({
                      title: "Session extended",
                      description: `Now ends at ${fmt(r.charge.newEndAt)}. ${formatMoney(r.charge.amount)} added.`,
                      tone: "success",
                    });
                    onClose();
                  },
                },
              );
            }}
          />
        </View>
      }
    >
      {p ? (
        <Text style={[styles.meta, { color: theme.foregroundMuted }]}>
          Ends at {fmt(p.currentEndAt)}.{" "}
          {p.freeUntil
            ? `Station free until ${fmt(p.freeUntil)} (up to ${formatDuration(p.maxMinutes)} more).`
            : `Nothing is booked after this session (up to ${formatDuration(p.maxMinutes)} more).`}
          {p.minMinutes > p.stepMinutes
            ? ` The session is past its end, so extend by at least ${formatDuration(p.minMinutes)}.`
            : ""}
        </Text>
      ) : null}

      <View style={styles.presetRow}>
        {PRESETS.map((m) => (
          <Button
            key={m}
            icon="add"
            size="sm"
            variant={minutes === m ? "primary" : "secondary"}
            label={`${m} min`}
            onPress={() => {
              setCustom("");
              pick(m);
            }}
          />
        ))}
      </View>

      <FormField
        label="Custom minutes"
        help="At least 30, in steps of 30 minutes"
        error={
          custom && !customValid
            ? "Enter 30, 60, 90 and so on: an extension is at least 30 minutes, in steps of 30."
            : undefined
        }
      >
        <Input
          value={custom}
          keyboardType="number-pad"
          onChangeText={(t) => {
            setCustom(t);
            const n = Number(t);
            pick(/^\d+$/.test(t) && n >= STEP && n % STEP === 0 ? n : null);
          }}
        />
      </FormField>

      {p && minutes !== null ? (
        p.available && p.price ? (
          <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
            <Text style={[styles.body, { color: theme.foreground }]}>
              Add {formatDuration(minutes)}: new end {p.newEndAt ? fmt(p.newEndAt) : ""}.{" "}
              <Text style={styles.bold}>{formatMoney(p.price)}</Text> will be added to the bill.
            </Text>
            {p.benefits &&
            (p.benefits.includedMinutes > 0 || Number(p.benefits.membershipDiscount?.amountMinor ?? 0) > 0) ? (
              <Text style={[styles.meta, { color: theme.foregroundSubtle }]}>
                Membership benefits applied
                {p.benefits.includedMinutes > 0 ? `: ${formatDuration(p.benefits.includedMinutes)} included` : ""}
                {Number(p.benefits.membershipDiscount?.amountMinor ?? 0) > 0
                  ? `${p.benefits.includedMinutes > 0 ? ", " : ": "}${formatMoney(p.benefits.membershipDiscount!)} off`
                  : ""}
                {p.benefits.listPrice ? ` (rate ${formatMoney(p.benefits.listPrice)})` : ""}.
              </Text>
            ) : null}
          </View>
        ) : (
          <View
            style={[
              styles.box,
              { backgroundColor: theme.tones.warning.bg, borderColor: theme.tones.warning.border + "66" },
            ]}
          >
            <Text style={[styles.body, { color: theme.tones.warning.fg }]}>
              {p.conflict?.message ?? "This much time cannot be added."}
              {p.allowedMinutes.length ? ` Possible: ${p.allowedMinutes.map((m) => `${m} min`).join(", ")}.` : ""}
            </Text>
          </View>
        )
      ) : null}

      <ActionError error={preview.error ?? extend.error} />
    </AppModal>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10 },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  meta: { fontSize: 13, lineHeight: 19 },
  body: { fontSize: 13, lineHeight: 19 },
  bold: { fontWeight: "700", fontVariant: ["tabular-nums"] },
  box: { borderRadius: radius.md, borderWidth: 1, padding: 12, gap: 4 },
});
