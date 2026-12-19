import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { StyleSheet, View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { confirmPaymentInputSchema, type ConfirmPaymentInput } from "@/lib/api/schemas";
import { useMembership, useMembershipActions } from "./hooks";

export function ConfirmMembershipUpiModal({
  membershipId,
  visible,
  onClose,
  onDone,
}: {
  membershipId: string;
  visible: boolean;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { toast } = useToast();
  const q = useMembership(membershipId);
  const { confirmUpi } = useMembershipActions();
  const m = q.data;

  const form = useForm<ConfirmPaymentInput>({
    resolver: zodResolver(confirmPaymentInputSchema),
    defaultValues: { utr: "", note: "" },
  });
  const { errors } = form.formState;

  const submit = form.handleSubmit((v) => {
    if (!m) return;
    confirmUpi.mutate(
      { id: m.id, ...(v.utr ? { utr: v.utr } : {}), notes: v.note?.trim() || undefined },
      {
        onSuccess: () => {
          toast({ title: "Membership payment confirmed", description: m.planName, tone: "success" });
          onClose();
          onDone?.();
        },
      },
    );
  });

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title="Confirm membership payment"
      description={
        m
          ? `Confirm the UPI payment for ${m.planName}. Check the bank app, then enter the UTR. The membership cannot be used until it is confirmed.`
          : "Loading the membership"
      }
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Close" onPress={onClose} />
          <Button
            icon="confirm"
            label="Confirm payment"
            loading={confirmUpi.isPending}
            disabled={!m}
            onPress={() => void submit()}
          />
        </View>
      }
    >
      <Controller
        control={form.control}
        name="utr"
        render={({ field: { onChange, value } }) => (
          <FormField
            label="UTR number (optional)"
            help="6 to 30 letters or digits, as shown in the bank statement."
            error={errors.utr?.message}
          >
            <Input
              value={value}
              onChangeText={onChange}
              autoCapitalize="characters"
              autoCorrect={false}
              error={Boolean(errors.utr)}
            />
          </FormField>
        )}
      />
      <Controller
        control={form.control}
        name="note"
        render={({ field: { onChange, value } }) => (
          <FormField label="Note (optional)" error={errors.note?.message}>
            <Input multiline value={value} onChangeText={onChange} />
          </FormField>
        )}
      />
      <ActionError error={confirmUpi.error ?? q.error} />
    </AppModal>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10 },
});
