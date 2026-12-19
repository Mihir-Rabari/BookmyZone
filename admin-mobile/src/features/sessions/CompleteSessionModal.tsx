import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { VenueDateTimePicker } from "@/components/ui/VenueDateTimePicker";
import { radius, useTheme } from "@/design-system/theme";
import { SettleBarModal } from "@/features/bar/BarModals";
import { useBarTab } from "@/features/bar/hooks";
import { isoToZonedLocal, zonedLocalToIso } from "@/features/bookings/time";
import type { SessionRecord, Settlement } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatMoney } from "@/lib/formatting";
import { useApi, useVenueMutation } from "@/lib/query/hooks";

export function CompleteSessionModal({
  session,
  visible,
  onClose,
  early = false,
}: {
  early?: boolean;
  session: Pick<
    SessionRecord,
    "id" | "version" | "startedAt" | "stationName" | "customerName" | "reservedMinutes" | "bookingId"
  >;
  visible: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const venue = useVenue();
  const api = useApi();
  const { toast } = useToast();
  const bar = useBarTab(session.bookingId, visible);
  const [settling, setSettling] = useState(false);
  const barDue = bar.data && BigInt(bar.data.due.amountMinor) > 0n ? bar.data : null;

  const [endLocal, setEndLocal] = useState(() => isoToZonedLocal(new Date().toISOString(), venue.timezone));
  const [endErr, setEndErr] = useState<string | null>(null);
  const [settlement, setSettlement] = useState<Settlement>("keep_full");

  const preview = useMutation({
    mutationFn: (actualEndAt: string) => api.sessions.endPreview(venue.id, session.id, { actualEndAt }),
  });
  const { mutate: runPreview, reset: resetPreview } = preview;

  useEffect(() => {
    const at = visible ? zonedLocalToIso(endLocal, venue.timezone) : null;
    if (at) runPreview(at);
    else resetPreview();
  }, [visible, endLocal, venue.timezone, runPreview, resetPreview]);

  const unused = preview.data && preview.data.unusedMinutes > 0 ? preview.data : null;
  const chosen = unused?.options.find((o) => o.settlement === settlement);
  const effective: Settlement = unused ? settlement : "keep_full";

  const complete = useVenueMutation({
    intent: "session.complete",
    mutationFn: (c, v: { actualEndAt: string; settlement: Settlement }) =>
      c.api.sessions.complete(
        c.venueId,
        session.id,
        { actualEndAt: v.actualEndAt, ...(v.settlement === "keep_full" ? {} : { settlement: v.settlement }) },
        { idempotencyKey: c.idempotencyKey, expectedVersion: session.version },
      ),
  });

  const submit = () => {
    setEndErr(null);
    const actualEndAt = zonedLocalToIso(endLocal, venue.timezone);
    if (!actualEndAt) {
      setEndErr("Enter a valid date and time");
      return;
    }
    const endMs = new Date(actualEndAt).getTime();
    const startedAt = session.startedAt;
    const startMs = startedAt ? new Date(startedAt).getTime() : null;
    if (startMs !== null && Math.floor(endMs / 60_000) < Math.floor(startMs / 60_000)) {
      setEndErr("The end cannot be before the session start");
      return;
    }
    complete.mutate(
      {
        actualEndAt: startedAt && startMs !== null && endMs < startMs ? startedAt : actualEndAt,
        settlement: effective,
      },
      {
        onSuccess: (r) => {
          const st = r.settlement;
          toast({
            title: early ? "Session ended" : "Session completed",
            description:
              st && st.settlement !== "keep_full"
                ? `${formatMoney(st.credit)} credited for ${st.unusedMinutes} unused minutes${
                    st.refund && BigInt(st.refund.amountMinor) > 0n ? `, ${formatMoney(st.refund)} refunded` : ""
                  }.`
                : r.ledgerOutcome,
            tone: "success",
          });
          onClose();
        },
      },
    );
  };

  return (
    <>
      <AppModal
        visible={visible && !settling}
        onClose={onClose}
        title={early ? "End session early" : "Complete session"}
        description={`${session.customerName} on ${session.stationName}. Reserved ${session.reservedMinutes} minutes. Time played beyond the booking is not charged; book extra time separately.`}
        footer={
          <View style={styles.footer}>
            <Button icon="play" variant="secondary" label="Keep running" onPress={onClose} />
            <Button
              icon="complete"
              label={early ? "End session" : "Complete session"}
              loading={complete.isPending}
              disabled={Boolean(barDue)}
              onPress={submit}
            />
          </View>
        }
      >
        <FormField label="Actual end" error={endErr ?? undefined} required>
          <VenueDateTimePicker label="Actual end" value={endLocal} onChange={setEndLocal} timeZone={venue.timezone} />
        </FormField>

        {unused ? (
          <View style={styles.settlementWrap}>
            <Text style={[styles.settlementTitle, { color: theme.foreground }]}>
              {unused.playedMinutes} minutes played, {unused.unusedMinutes} unused. What happens to the unused time?
            </Text>
            {unused.options.map((o) => {
              const selected = settlement === o.settlement;
              const label =
                o.settlement === "keep_full"
                  ? "Keep the full amount"
                  : o.settlement === "credit_unused"
                    ? "Credit the unused time"
                    : "Refund the unused time";
              const detail =
                o.settlement === "keep_full"
                  ? `The bill stays ${formatMoney(unused.billed)}.`
                  : o.settlement === "credit_unused"
                    ? `${formatMoney(o.credit)} comes off the bill, which becomes ${formatMoney(o.billedAfter)}.`
                    : `${formatMoney(o.credit)} comes off the bill and ${formatMoney(o.refund)} is paid back (needs a fresh authenticator code).`;
              return (
                <Pressable
                  key={o.settlement}
                  onPress={() => setSettlement(o.settlement)}
                  style={[
                    styles.radioCard,
                    {
                      borderColor: selected ? theme.primary : theme.border,
                      backgroundColor: selected ? theme.primarySubtle : theme.surfaceMuted,
                    },
                  ]}
                >
                  <Text style={[styles.radioLabel, { color: theme.foreground }]}>{label}</Text>
                  <Text style={[styles.radioDetail, { color: theme.foregroundMuted }]}>{detail}</Text>
                </Pressable>
              );
            })}
            {chosen && settlement !== "keep_full" && BigInt(chosen.credit.amountMinor) === 0n ? (
              <Text style={[styles.radioDetail, { color: theme.foregroundSubtle }]}>
                Nothing was billed for this time, so there is nothing to credit.
              </Text>
            ) : null}
          </View>
        ) : null}

        {barDue ? (
          <View
            style={[
              styles.barWarn,
              { backgroundColor: theme.tones.warning.bg, borderColor: theme.tones.warning.border + "66" },
            ]}
          >
            <Text style={[styles.barWarnText, { color: theme.tones.warning.fg }]}>
              The bar tab has {formatMoney(barDue.due)} due. It must be paid before the session can end.
            </Text>
            <Button icon="collect" size="sm" label="Mark bar tab paid" onPress={() => setSettling(true)} />
          </View>
        ) : null}

        <ActionError error={complete.error} />
      </AppModal>

      {settling && barDue ? (
        <SettleBarModal bookingId={session.bookingId} tab={barDue} visible onClose={() => setSettling(false)} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10 },
  settlementWrap: { gap: 8 },
  settlementTitle: { fontSize: 13, fontWeight: "700", lineHeight: 19 },
  radioCard: { borderRadius: radius.md, borderWidth: 1.5, padding: 12, gap: 3 },
  radioLabel: { fontSize: 14, fontWeight: "700" },
  radioDetail: { fontSize: 12, lineHeight: 17 },
  barWarn: { borderRadius: radius.md, borderWidth: 1, padding: 12, gap: 10, alignItems: "flex-start" },
  barWarnText: { fontSize: 13, lineHeight: 18, fontWeight: "600" },
});
