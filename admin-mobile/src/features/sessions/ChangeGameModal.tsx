import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { SelectModal } from "@/components/ui/SelectModal";
import { useToast } from "@/components/ui/Toast";
import { radius, useTheme } from "@/design-system/theme";
import type { Booking, ChangeGameInput, SessionRecord } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { fitsStation } from "@/lib/compat";
import { formatDuration, formatMoney } from "@/lib/formatting";
import { useApi, useResourceList, useVenueMutation } from "@/lib/query/hooks";

export const OTHER_GAME = "other";
export const OTHER_GAME_LABEL = "Other / switch during session";

export function ChangeGameModal({
  session,
  booking,
  visible,
  onClose,
}: {
  session: Pick<SessionRecord, "id" | "version" | "stationName" | "customerName">;
  booking: Pick<Booking, "stationId" | "gameId" | "gameName" | "gameChoice">;
  visible: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const venue = useVenue();
  const api = useApi();
  const { toast } = useToast();
  const games = useResourceList("games", { limit: 100 });
  const stations = useResourceList("stations", { limit: 100 });
  const [choice, setChoice] = useState("");
  const [otherName, setOtherName] = useState("");
  const [reason, setReason] = useState("");

  const station = stations.data?.items.find((s) => s.id === booking.stationId);
  const options = (games.data?.items ?? [])
    .filter((g) => g.status === "active" && g.id !== booking.gameId && (!station || fitsStation(g, station)))
    .map((g) => ({ value: g.id, label: g.name }));
  if (booking.gameChoice !== "other") {
    options.push({ value: OTHER_GAME, label: OTHER_GAME_LABEL });
  }
  const currentName = booking.gameName ?? (booking.gameChoice === "other" ? "Other" : "no game");

  const input = (): ChangeGameInput =>
    choice === OTHER_GAME
      ? { gameChoice: "other", ...(otherName.trim() ? { otherGameName: otherName.trim() } : {}) }
      : { gameId: choice };

  const preview = useMutation({
    mutationFn: (i: ChangeGameInput) => api.sessions.changeGamePreview(venue.id, session.id, i),
  });
  const change = useVenueMutation({
    intent: "session.change-game",
    mutationFn: (c, v: ChangeGameInput) =>
      c.api.sessions.changeGame(c.venueId, session.id, v, {
        idempotencyKey: c.idempotencyKey,
        expectedVersion: session.version,
      }),
  });

  const { mutate: runPreview, reset: resetPreview } = preview;
  const trimmedName = otherName.trim();
  useEffect(() => {
    if (!visible || !choice) {
      resetPreview();
      return;
    }
    runPreview(
      choice === OTHER_GAME
        ? { gameChoice: "other", ...(trimmedName ? { otherGameName: trimmedName } : {}) }
        : { gameId: choice },
    );
  }, [visible, choice, trimmedName, runPreview, resetPreview]);

  const p = preview.data;
  const diff = p ? Number(p.difference.amountMinor) : 0;

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title="Change game"
      description={`${session.customerName} on ${session.stationName} is playing ${currentName}. Time already played stays at that rate; the rest is billed at the new game's rate.`}
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Not now" onPress={onClose} />
          <Button
            icon="games"
            label="Change game"
            loading={change.isPending}
            disabled={!choice || !p}
            onPress={() =>
              change.mutate(
                { ...input(), ...(reason.trim() ? { reason: reason.trim() } : {}) },
                {
                  onSuccess: (r) => {
                    toast({
                      title: "Game changed",
                      description: r.charge
                        ? `${r.change.to?.name ?? "Other"}: ${formatMoney(r.charge.amount)} ${
                            Number(r.charge.amount.amountMinor) < 0 ? "credited" : "added"
                          }.`
                        : `${r.change.to?.name ?? "Other"}: the bill stays the same.`,
                      tone: "success",
                    });
                    onClose();
                  },
                },
              )
            }
          />
        </View>
      }
    >
      <FormField label="New game">
        <SelectModal
          title="New game"
          value={choice}
          placeholder="Choose a game"
          options={options}
          onValueChange={(v) => {
            change.reset();
            setChoice(v);
          }}
        />
      </FormField>

      {choice === OTHER_GAME ? (
        <FormField label="Game name" help="Optional. What the customer is playing, for the record.">
          <Input value={otherName} onChangeText={setOtherName} maxLength={80} />
        </FormField>
      ) : null}

      {p ? (
        <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
          <Text style={[styles.body, { color: theme.foreground }]}>
            {p.from.name ?? "No game"} to {p.to.name ?? "Other"} for the remaining{" "}
            {formatDuration(p.remainingMinutes)}
            {p.pricedMinutes !== p.remainingMinutes ? ` (priced as ${formatDuration(p.pricedMinutes)})` : ""}:{" "}
            {diff > 0 ? (
              <Text style={styles.bold}>{formatMoney(p.difference)} will be added to the bill.</Text>
            ) : diff < 0 ? (
              <Text style={styles.bold}>
                {formatMoney({ ...p.difference, amountMinor: String(-diff) })} will be credited.
              </Text>
            ) : (
              <Text style={styles.bold}>no change to the bill.</Text>
            )}
          </Text>
          <Text style={[styles.meta, { color: theme.foregroundSubtle }]}>
            {formatMoney(p.fromPrice)} for the old game, {formatMoney(p.toPrice)} for the new one.
          </Text>
        </View>
      ) : null}

      <FormField label="Reason" help="Optional">
        <Input value={reason} onChangeText={setReason} maxLength={500} />
      </FormField>

      <ActionError error={preview.error ?? change.error} />
    </AppModal>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10 },
  box: { borderRadius: radius.md, borderWidth: 1, padding: 12, gap: 4 },
  body: { fontSize: 13, lineHeight: 19 },
  bold: { fontWeight: "700" },
  meta: { fontSize: 12, lineHeight: 17 },
});
