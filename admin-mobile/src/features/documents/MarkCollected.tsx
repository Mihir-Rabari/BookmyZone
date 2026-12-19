import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { FormField, Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { radius, useTheme } from "@/design-system/theme";
import { minorToMajorInput, parseMajorToMinor } from "@/features/payments/lib";
import { ApiError, describeError } from "@/lib/api";
import type { Money } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";
import { useCollectBookingDue } from "./hooks";

export function MarkCollected({
  bookingId,
  due,
  onDone,
}: {
  bookingId: string;
  due: Money;
  onDone?: () => void;
}) {
  const theme = useTheme();
  const { toast } = useToast();
  const collect = useCollectBookingDue(bookingId);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "upi">("cash");
  const [utr, setUtr] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    const minor = amount.trim() ? parseMajorToMinor(amount) : undefined;
    if (amount.trim() && !minor) {
      setError("Enter an amount greater than zero, with at most 2 decimals");
      return;
    }
    if (minor && BigInt(minor) > BigInt(due.amountMinor)) {
      setError(`Cannot exceed ${formatMoney(due)}`);
      return;
    }
    try {
      const r = await collect.mutateAsync({
        ...(minor ? { amountMinor: minor } : {}),
        method,
        ...(method === "upi" && utr.trim() ? { utr: utr.trim() } : {}),
      });
      const left = BigInt(r.balance.due.amountMinor);
      toast({
        tone: "success",
        title: left === 0n ? "Marked collected" : "Part payment recorded",
        description:
          left === 0n ? "Nothing is due on this booking now." : `Still due: ${formatMoney(r.balance.due)}.`,
      });
      setAmount("");
      setUtr("");
      onDone?.();
    } catch (err) {
      setError(
        err instanceof ApiError && err.fieldErrors?.amountMinor
          ? err.fieldErrors.amountMinor[0]
          : err instanceof ApiError && err.fieldErrors?.utr
            ? err.fieldErrors.utr[0]
            : describeError(err).message,
      );
    }
  };

  return (
    <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
      <ChoiceGroup
        accessibilityLabel="Collected by"
        value={method}
        onChange={(v) => setMethod(v as "cash" | "upi")}
        options={[
          { value: "cash", label: "Cash" },
          { value: "upi", label: "UPI" },
        ]}
      />
      <FormField
        label="Amount collected"
        help={`Leave empty to collect the full ${formatMoney(due)}, or enter a part payment.`}
        error={error ?? undefined}
      >
        <Input
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          placeholder={minorToMajorInput(due)}
        />
      </FormField>
      {method === "upi" ? (
        <FormField label="UPI reference (UTR)" help="Optional. Each reference can be used once.">
          <Input value={utr} onChangeText={setUtr} autoCapitalize="characters" autoCorrect={false} />
        </FormField>
      ) : null}
      <Button
        icon="collect"
        label="Mark collected"
        loading={collect.isPending}
        onPress={() => void submit()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
    gap: 12,
  },
});
