import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField, Input, PasswordInput } from "@/components/ui/Input";
import { spacing, useTheme } from "@/design-system/theme";
import { ApiError, describeError, getApiClient } from "@/lib/api";
import { useSession } from "@/lib/auth/session";
import { queryKeys } from "@/lib/query/keys";

const MIN_PASSWORD_LENGTH = 12;

const schema = z
  .object({
    currentPassword: z.string().min(1, "Enter the temporary password"),
    newPassword: z
      .string()
      .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
      .max(128, "Use at most 128 characters"),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, { path: ["confirm"], message: "Passwords do not match" })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ["newPassword"],
    message: "Choose a password different from the temporary one",
  });
type Values = z.infer<typeof schema>;

export default function ChangePasswordScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const qc = useQueryClient();
  const { logout } = useSession();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: "", newPassword: "", confirm: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (v) => {
    setFormError(null);
    try {
      await getApiClient().auth.changePassword({
        currentPassword: v.currentPassword,
        newPassword: v.newPassword,
      });
      await qc.invalidateQueries({ queryKey: queryKeys.session });
      router.replace("/(tabs)");
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, msgs] of Object.entries(e.fieldErrors)) {
          if (field === "currentPassword" || field === "newPassword") {
            form.setError(field, { message: msgs[0] });
          }
        }
      }
      setFormError(describeError(e).message);
    }
  });

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={[styles.flex, { backgroundColor: theme.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Text style={[styles.title, { color: theme.foreground }]}>Change password</Text>
          <Text style={[styles.subtitle, { color: theme.foregroundMuted }]}>
            Replace your temporary password before continuing.
          </Text>
        </View>

        <Card>
          {formError ? (
            <Text style={[styles.error, { color: theme.tones.danger.fg }]}>{formError}</Text>
          ) : null}

          <Controller
            control={form.control}
            name="currentPassword"
            render={({ field: { onChange, value } }) => (
              <FormField label="Temporary password" error={errors.currentPassword?.message} required>
                <PasswordInput value={value} onChangeText={onChange} />
              </FormField>
            )}
          />
          <Controller
            control={form.control}
            name="newPassword"
            render={({ field: { onChange, value } }) => (
              <FormField
                label="New password"
                help={`At least ${MIN_PASSWORD_LENGTH} characters.`}
                error={errors.newPassword?.message}
                required
              >
                <PasswordInput value={value} onChangeText={onChange} />
              </FormField>
            )}
          />
          <Controller
            control={form.control}
            name="confirm"
            render={({ field: { onChange, value } }) => (
              <FormField label="Confirm new password" error={errors.confirm?.message} required>
                <PasswordInput value={value} onChangeText={onChange} />
              </FormField>
            )}
          />

          <Button
            icon="key"
            size="lg"
            fullWidth
            label="Change password"
            loading={isSubmitting}
            onPress={() => void onSubmit()}
          />
          <Button
            icon="logout"
            variant="secondary"
            fullWidth
            label="Sign out"
            onPress={() => void logout()}
          />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
    gap: spacing.xl,
  },
  header: {
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontSize: 24,
    fontWeight: "800",
  },
  subtitle: {
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
  },
  error: {
    fontSize: 13,
    fontWeight: "600",
  },
});
