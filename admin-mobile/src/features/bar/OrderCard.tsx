import { memo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { useTheme } from "@/design-system/theme";
import type { BarOrder } from "@/lib/api/bar";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useBarMutation } from "./hooks";

export const OrderCard = memo(function OrderCard({ order }: { order: BarOrder }) {
  const theme = useTheme();
  const venue = useVenue();
  const { toast } = useToast();
  const serve = useBarMutation((api, v: BarOrder) => api.serve(v.id, v.version));
  const cancel = useBarMutation((api, v: BarOrder) => api.cancel(v.id, v.version, "Cancelled from the bar screen"));

  const tone = order.state === "placed" ? "warning" : order.state === "served" ? "success" : "neutral";
  const badgeLabel = order.state === "placed" ? "To serve" : order.state === "served" ? "Served" : "Cancelled";

  return (
    <Card>
      <View style={styles.header}>
        <View style={styles.titleWrap}>
          <Text style={[styles.title, { color: theme.foreground }]}>
            {order.stationLabel ?? "Station"}: {order.customerName ?? "Customer"}
          </Text>
          <Text style={[styles.meta, { color: theme.foregroundSubtle }]}>
            {formatInstant(order.createdAt, venue.timezone, { timeStyle: "short" })} ·{" "}
            {order.source === "customer" ? "ordered in the app" : "added by staff"}
          </Text>
        </View>
        <Badge tone={tone}>{badgeLabel}</Badge>
      </View>

      <View style={styles.lines}>
        {order.lines.map((l) => (
          <Text key={l.itemId} style={[styles.line, { color: theme.foreground }]}>
            {l.qty} × {l.name}
          </Text>
        ))}
      </View>

      <Text style={[styles.total, { color: theme.foreground }]}>{formatMoney(order.total)}</Text>
      <ActionError error={serve.error ?? cancel.error} />

      {order.state === "placed" ? (
        <View style={styles.actions}>
          <Button
            icon="check"
            label="Serve"
            style={styles.flex}
            loading={serve.isPending}
            onPress={() =>
              serve.mutate(order, {
                onSuccess: () => toast({ title: "Served", description: order.customerName ?? "", tone: "success" }),
              })
            }
          />
          <Button
            icon="close"
            variant="secondary"
            label="Cancel order"
            style={styles.flex}
            loading={cancel.isPending}
            onPress={() => cancel.mutate(order)}
          />
        </View>
      ) : null}
    </Card>
  );
});

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 10,
  },
  titleWrap: { flex: 1, gap: 2 },
  title: { fontSize: 15, fontWeight: "700" },
  meta: { fontSize: 12 },
  lines: { gap: 3 },
  line: { fontSize: 14 },
  total: { fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 8 },
  flex: { flex: 1 },
});
