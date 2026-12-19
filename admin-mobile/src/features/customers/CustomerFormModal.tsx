import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { StyleSheet, Text, View } from "react-native";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { radius, useTheme } from "@/design-system/theme";
import { ApiError, describeError } from "@/lib/api";
import type { Customer } from "@/lib/api/schemas";
import { useResourceMutations } from "@/lib/query/hooks";
import { customerFormSchema, toCustomerPayload, type CustomerFormValues } from "./customer-form";

export function CustomerFormModal({
  visible,
  onClose,
  initial,
  onSaved,
}: {
  visible: boolean;
  onClose: () => void;
  initial?: { name?: string; phone?: string };
  onSaved: (c: Customer) => void;
}) {
  const theme = useTheme();
  const mutations = useResourceMutations("customers");
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<CustomerFormValues>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: {
      name: initial?.name ?? "",
      phone: initial?.phone ?? "",
      email: "",
    },
  });
  const { errors } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const saved = await mutations.create.mutateAsync(toCustomerPayload(values));
      onSaved(saved);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, msgs] of Object.entries(e.fieldErrors)) {
          if (field === "name" || field === "phone" || field === "email") {
            form.setError(field, { message: msgs[0] });
          }
        }
      }
      setFormError(describeError(e).message);
    }
  });

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title="New customer"
      description="A stable customer ID and the default free plan are assigned automatically."
      footer={
        <View style={styles.footer}>
          <Button variant="secondary" label="Cancel" onPress={onClose} />
          <Button icon="save" label="Create customer" loading={mutations.create.isPending} onPress={() => void submit()} />
        </View>
      }
    >
      {formError ? (
        <View style={[styles.errBox, { backgroundColor: theme.tones.danger.bg, borderColor: theme.tones.danger.border + "66" }]}>
          <Text style={[styles.errText, { color: theme.tones.danger.fg }]}>{formError}</Text>
        </View>
      ) : null}

      <Controller
        control={form.control}
        name="name"
        render={({ field: { onChange, value } }) => (
          <FormField label="Name" error={errors.name?.message} required>
            <Input value={value} onChangeText={onChange} placeholder="Full name" error={Boolean(errors.name)} />
          </FormField>
        )}
      />
      <Controller
        control={form.control}
        name="phone"
        render={({ field: { onChange, value } }) => (
          <FormField label="Phone" error={errors.phone?.message} required>
            <Input
              value={value}
              onChangeText={onChange}
              keyboardType="phone-pad"
              placeholder="9876543210"
              error={Boolean(errors.phone)}
            />
          </FormField>
        )}
      />
      <Controller
        control={form.control}
        name="email"
        render={({ field: { onChange, value } }) => (
          <FormField label="Email" error={errors.email?.message}>
            <Input
              value={value}
              onChangeText={onChange}
              keyboardType="email-address"
              autoCapitalize="none"
              placeholder="optional@email.com"
              error={Boolean(errors.email)}
            />
          </FormField>
        )}
      />
    </AppModal>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10 },
  errBox: { borderRadius: radius.md, borderWidth: 1, padding: 12 },
  errText: { fontSize: 13, fontWeight: "500" },
});
