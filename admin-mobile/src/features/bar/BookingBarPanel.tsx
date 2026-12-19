import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useTheme } from "@/design-system/theme";
import { formatMoney } from "@/lib/formatting";
import { NewOrderModal, SettleBarModal } from "./BarModals";
import { OrderCard } from "./OrderCard";
import { useBarTab } from "./hooks";

export function BookingBarPanel({ bookingId, state }: { bookingId: string; state: string }) {
  const theme = useTheme();
  const tab = useBarTab(bookingId, state === "live" || state === "completed");
  const [adding, setAdding] = useState(false);
  const [settling, setSettling] = useState(false);

  if (state !== "live" && state !== "completed") return null;
  if (!tab.data) return null;
  const t = tab.data;
  const due = BigInt(t.due.amountMinor) > 0n;
  if (state === "completed" && t.orders.length === 0) return null;

  return (
    <Card>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.foreground }]}>Bar tab</Text>
        <View style={styles.badges}>
          {due ? (
            <Badge tone="warning">{`${formatMoney(t.due)} due`}</Badge>
          ) : t.orders.length ? (
            <Badge tone="success">Paid</Badge>
          ) : null}
        </View>
      </View>

      <View style={styles.actions}>
        {state === "live" ? (
          <Button icon="add" size="sm" variant="secondary" label="Add order" onPress={() => setAdding(true)} />
        ) : null}
        {due ? (
          <Button icon="collect" size="sm" label="Mark paid" onPress={() => setSettling(true)} />
        ) : null}
      </View>

      {t.orders.length === 0 ? (
        <Text style={[styles.muted, { color: theme.foregroundMuted }]}>Nothing ordered yet.</Text>
      ) : (
        <View style={styles.orders}>
          <Text style={[styles.muted, { color: theme.foregroundMuted }]}>
            Ordered {formatMoney(t.ordered)}, paid {formatMoney(t.paid)}. The session cannot end while a bar amount is due.
          </Text>
          {t.orders.map((o) => (
            <OrderCard key={o.id} order={o} />
          ))}
        </View>
      )}

      <NewOrderModal bookingId={bookingId} visible={adding} onClose={() => setAdding(false)} />
      {settling ? (
        <SettleBarModal bookingId={bookingId} tab={t} visible onClose={() => setSettling(false)} />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  title: { fontSize: 16, fontWeight: "700" },
  badges: { flexDirection: "row", gap: 6 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  muted: { fontSize: 13, lineHeight: 18 },
  orders: { gap: 10 },
});
