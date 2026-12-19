import { StyleSheet, Text, View } from "react-native";
import { radius, useTheme } from "@/design-system/theme";
import { REWARD_RULES, TARIFF_NOTE, rewardPreview } from "@/features/loyalty/reward-rules";
import type { Quote } from "@/lib/api/schemas";
import { formatDuration, formatMoney } from "@/lib/formatting";

export function QuoteBenefits({ quote, rewardRequested }: { quote: Quote; rewardRequested: boolean }) {
  const theme = useTheme();
  const p = rewardPreview(quote);
  return (
    <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
      <Text style={[styles.note, { color: theme.foregroundSubtle }]}>{TARIFF_NOTE}</Text>
      {p.includedMinutes > 0 ? (
        <Text style={[styles.body, { color: theme.foreground }]}>
          Included membership minutes applied: <Text style={styles.bold}>{formatDuration(p.includedMinutes)}</Text>. They are reserved when the booking is made.
        </Text>
      ) : null}
      {p.rewardMinutes > 0 ? (
        <View style={styles.list}>
          <Text style={[styles.body, { color: theme.foreground }]}>
            Reward minutes applied: <Text style={styles.bold}>{formatDuration(p.rewardMinutes)}</Text>
          </Text>
          {quote.lines
            .filter((l) => (l.rewardMinutes ?? 0) > 0)
            .map((l) => (
              <Text key={l.label} style={[styles.item, { color: theme.foreground }]}>
                • {l.label}: {formatDuration(l.rewardMinutes ?? 0)} reward
                {l.discount ? `, ${formatMoney(l.discount)} off` : ""}
                {l.paidMinutes !== undefined ? `, ${formatDuration(l.paidMinutes)} paid` : ""}
              </Text>
            ))}
          {p.unaffectedLines.length ? (
            <Text style={[styles.note, { color: theme.foregroundSubtle }]}>
              No reward minutes on: {p.unaffectedLines.join(", ")}.
            </Text>
          ) : null}
        </View>
      ) : rewardRequested ? (
        <Text style={[styles.body, { color: theme.foregroundMuted }]}>
          The server applied no reward minutes to this quote. The customer may not have any that are eligible for this booking.
        </Text>
      ) : null}
      <View style={styles.list}>
        {REWARD_RULES.map((r) => (
          <Text key={r} style={[styles.rule, { color: theme.foregroundSubtle }]}>
            • {r}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  note: {
    fontSize: 12,
    lineHeight: 16,
  },
  body: {
    fontSize: 13,
    lineHeight: 18,
  },
  bold: {
    fontWeight: "700",
  },
  list: {
    gap: 3,
  },
  item: {
    fontSize: 12,
    lineHeight: 17,
  },
  rule: {
    fontSize: 11,
    lineHeight: 15,
  },
});
