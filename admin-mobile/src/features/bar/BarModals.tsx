import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { FormField, Input } from "@/components/ui/Input";
import { SelectModal } from "@/components/ui/SelectModal";
import { useToast } from "@/components/ui/Toast";
import { radius, useTheme } from "@/design-system/theme";
import { minorToRupees, rupeesToMinor } from "@/features/payments/lib";
import type { BarItem, BarTab } from "@/lib/api/bar";
import { formatMoney } from "@/lib/formatting";
import { useBookings } from "@/lib/query/hooks";
import { useBarItems, useBarMutation } from "./hooks";

export function NewOrderModal({
  bookingId,
  visible,
  onClose,
}: {
  bookingId?: string;
  visible: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const { toast } = useToast();
  const items = useBarItems();
  const live = useBookings({ state: "live", limit: 50 });
  const [booking, setBooking] = useState(bookingId ?? "");
  const [qty, setQty] = useState<Record<string, number>>({});

  const activeBooking = bookingId ?? booking;
  const menu = (items.data ?? []).filter((i) => i.active && i.stockQty > 0);
  const lines = Object.entries(qty)
    .filter(([, n]) => n > 0)
    .map(([itemId, n]) => ({ itemId, qty: n }));
  const total = lines.reduce(
    (s, l) => s + BigInt(menu.find((i) => i.id === l.itemId)?.price.amountMinor ?? "0") * BigInt(l.qty),
    0n,
  );
  const save = useBarMutation((api, v: { bookingId: string; lines: { itemId: string; qty: number }[] }) =>
    api.createOrder(v),
  );

  const bump = (i: BarItem, d: number) =>
    setQty((q) => ({ ...q, [i.id]: Math.max(0, Math.min(i.stockQty, (q[i.id] ?? 0) + d)) }));

  const submit = () => {
    if (!activeBooking || lines.length === 0) return;
    save.mutate(
      { bookingId: activeBooking, lines },
      {
        onSuccess: () => {
          toast({
            title: "Order placed",
            description: "It is on the session tab and waiting to be served.",
            tone: "success",
          });
          setQty({});
          if (!bookingId) setBooking("");
          onClose();
        },
      },
    );
  };

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title="New bar order"
      description="Added to the tab of a live session. The customer pays the tab before the session ends."
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Close" onPress={onClose} />
          <Button
            icon="cart"
            label="Place order"
            loading={save.isPending}
            disabled={!activeBooking || lines.length === 0}
            onPress={submit}
          />
        </View>
      }
    >
      {bookingId ? null : (
        <FormField label="Session" required>
          <SelectModal
            title="Choose a live session"
            value={booking}
            onValueChange={setBooking}
            placeholder="Choose a live session"
            options={(live.data?.items ?? []).map((b) => ({
              value: b.id,
              label: `${b.stationName}: ${b.customerName}`,
            }))}
          />
        </FormField>
      )}

      {menu.length === 0 ? (
        <Text style={[styles.muted, { color: theme.foregroundMuted }]}>
          Nothing is in stock. Add stock in the admin console first.
        </Text>
      ) : (
        <View style={styles.menuList}>
          {menu.map((i) => (
            <View
              key={i.id}
              style={[styles.menuRow, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
            >
              <View style={styles.menuInfo}>
                <Text style={[styles.itemName, { color: theme.foreground }]}>{i.name}</Text>
                <Text style={[styles.itemMeta, { color: theme.foregroundSubtle }]}>
                  {formatMoney(i.price)} · {i.stockQty} left
                </Text>
              </View>
              <View style={styles.stepper}>
                <Button
                  size="sm"
                  variant="secondary"
                  label="−"
                  accessibilityLabel={`Less ${i.name}`}
                  onPress={() => bump(i, -1)}
                />
                <Text style={[styles.qty, { color: theme.foreground }]}>{qty[i.id] ?? 0}</Text>
                <Button
                  size="sm"
                  variant="secondary"
                  label="+"
                  accessibilityLabel={`More ${i.name}`}
                  onPress={() => bump(i, 1)}
                />
              </View>
            </View>
          ))}
        </View>
      )}

      <Text style={[styles.total, { color: theme.foreground }]}>
        Total {formatMoney({ amountMinor: String(total), currency: "INR" })}
      </Text>
      <ActionError error={save.error} />
    </AppModal>
  );
}

export function SettleBarModal({
  bookingId,
  tab,
  visible,
  onClose,
}: {
  bookingId: string;
  tab: BarTab;
  visible: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const { toast } = useToast();
  const [method, setMethod] = useState<"cash" | "upi">("cash");
  const [utr, setUtr] = useState("");
  const [amount, setAmount] = useState(minorToRupees(tab.due.amountMinor));
  const [err, setErr] = useState<string | null>(null);
  const save = useBarMutation((api, v: { method: "cash" | "upi"; utr?: string; amountMinor: string }) =>
    api.settle(bookingId, v),
  );

  const submit = () => {
    const amountMinor = rupeesToMinor(amount);
    if (amountMinor === null || BigInt(amountMinor) <= 0n) {
      setErr("Enter the amount received, such as 250 or 250.50");
      return;
    }
    if (BigInt(amountMinor) > BigInt(tab.due.amountMinor)) {
      setErr(`At most ${formatMoney(tab.due)} is due`);
      return;
    }
    if (utr.trim() && !/^[A-Za-z0-9]{6,30}$/.test(utr.trim())) {
      setErr("A UTR is 6 to 30 letters or digits (or leave it empty)");
      return;
    }
    setErr(null);
    save.mutate(
      { method, amountMinor, ...(utr.trim() ? { utr: utr.trim() } : {}) },
      {
        onSuccess: (r) => {
          toast({
            title: "Bar tab updated",
            description: r.due.amountMinor === "0" ? "Paid in full" : `${formatMoney(r.due)} still due`,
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
      title="Mark bar tab paid"
      description={`${formatMoney(tab.due)} is due for bar orders.`}
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Close" onPress={onClose} />
          <Button icon="collect" label="Mark paid" loading={save.isPending} onPress={submit} />
        </View>
      }
    >
      <FormField label="Paid by">
        <ChoiceGroup
          accessibilityLabel="Paid by"
          value={method}
          onChange={(v) => setMethod(v as "cash" | "upi")}
          options={[
            { value: "cash", label: "Cash" },
            { value: "upi", label: "UPI" },
          ]}
        />
      </FormField>

      <FormField label="Amount received (₹)" required>
        <Input value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      </FormField>

      {method === "upi" ? (
        <FormField label="UTR (optional)" help="6 to 30 letters or digits, if you have it.">
          <Input value={utr} onChangeText={setUtr} autoCapitalize="characters" autoCorrect={false} />
        </FormField>
      ) : null}

      {err ? <Text style={[styles.errText, { color: theme.tones.danger.fg }]}>{err}</Text> : null}
      <ActionError error={save.error} />
    </AppModal>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10 },
  menuList: { gap: 8 },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 10,
  },
  menuInfo: { flex: 1, gap: 2 },
  itemName: { fontSize: 14, fontWeight: "600" },
  itemMeta: { fontSize: 12 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 6 },
  qty: { minWidth: 24, textAlign: "center", fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] },
  total: { fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] },
  muted: { fontSize: 13 },
  errText: { fontSize: 13, fontWeight: "600" },
});
