import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { radius, useTheme } from "@/design-system/theme";
import type { Dues } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";

export function CustomerDuesPanel({
  query,
}: {
  query: { isPending: boolean; error: Error | null; data?: Dues; refetch: () => unknown };
}) {
  const theme = useTheme();
  const venue = useVenue();
  const router = useRouter();

  if (query.isPending) return <LoadingState label="Loading dues" />;
  if (query.error || !query.data) {
    return <ErrorState error={query.error ?? new Error("No data")} onRetry={() => void query.refetch()} />;
  }

  return (
    <View style={styles.wrap}>
      <Text style={[styles.summary, { color: theme.foreground }]}>
        Total due: <Text style={styles.bold}>{formatMoney(query.data.totalDue)}</Text> across{" "}
        {query.data.count} booking{query.data.count === 1 ? "" : "s"}.
      </Text>
      {query.data.items.length === 0 ? (
        <Text style={[styles.muted, { color: theme.foregroundMuted }]}>No outstanding dues.</Text>
      ) : (
        query.data.items.map((d) => (
          <Pressable
            key={d.bookingId}
            accessibilityRole="button"
            onPress={() => router.push(`/bookings/${d.bookingId}`)}
            style={[styles.row, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
          >
            <View style={styles.left}>
              <Text style={[styles.ref, { color: theme.primaryText }]}>Booking {d.bookingReference}</Text>
              <Text style={[styles.muted, { color: theme.foregroundSubtle }]}>
                {formatInstant(d.scheduledStartAt, venue.timezone)}, {d.state}
              </Text>
            </View>
            <View style={styles.right}>
              <Text style={[styles.due, { color: theme.foreground }]}>
                {formatMoney(d.due)} due
              </Text>
              <Text style={[styles.muted, { color: theme.foregroundSubtle }]}>
                {d.paymentStatus === "partially_paid" ? "partly paid" : "unpaid"}
              </Text>
            </View>
          </Pressable>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  summary: { fontSize: 13 },
  bold: { fontWeight: "700", fontVariant: ["tabular-nums"] },
  muted: { fontSize: 12 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
    padding: 10,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  left: { flex: 1, gap: 2 },
  right: { alignItems: "flex-end", gap: 2 },
  ref: { fontSize: 13, fontWeight: "600" },
  due: { fontSize: 13, fontWeight: "700", fontVariant: ["tabular-nums"] },
});
