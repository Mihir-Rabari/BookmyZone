import { View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import type { AttentionCase } from "@/lib/api/schemas";
import { useVenueMutation } from "@/lib/query/hooks";

/** One tap closes an overrun alert. The booking and session are untouched; the dismissal is audited. */
export function DismissButton({ item }: { item: AttentionCase }) {
  const { toast } = useToast();
  const dismiss = useVenueMutation({
    intent: "attention.dismiss",
    mutationFn: (c, v: { id: string; version: number }) =>
      c.api.attention.resolve(c.venueId, v.id, { action: "dismiss" }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.version }),
  });
  return (
    <View style={{ gap: 4 }}>
      <Button
        icon="close"
        size="lg"
        variant="secondary"
        label="Dismiss"
        loading={dismiss.isPending}
        onPress={() => dismiss.mutate({ id: item.id, version: item.version }, { onSuccess: () => toast({ title: "Alert dismissed", tone: "success" }) })}
      />
      <ActionError error={dismiss.error} />
    </View>
  );
}
