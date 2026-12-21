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
import { FormField, Input } from "@/components/ui/Input";
import { spacing, useTheme } from "@/design-system/theme";
import { ApiError, describeError, getApiClient } from "@/lib/api";
import { cookieJar } from "@/lib/api/cookie-jar";
import { ANONYMOUS } from "@/lib/auth/session";
import { queryKeys } from "@/lib/query/keys";

const schema = z.object({
  code: z.string().regex(/^\d{6}$/, "Enter the 6 digit code"),
});
type Values = z.infer<typeof schema>;

export default function MfaScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { code: "" },
  });

  const backToLogin = () => {
    void cookieJar.clear();
    qc.setQueryData(queryKeys.session, ANONYMOUS);
    router.replace("/login");
  };

  const onSubmit = form.handleSubmit(async ({ code }) => {
    setFormError(null);
    try {
      const session = await getApiClient().auth.verifyMfa({ code });
      qc.setQueryData(queryKeys.session, { kind: "authenticated", session });
      router.replace("/(tabs)");
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors?.code) {
        form.setError("code", { message: e.fieldErrors.code[0] });
      } else if (e instanceof ApiError && e.code === "INVALID_CODE") {
        form.setError("code", { message: "That code is not correct. Try the current code from your authenticator app." });
      } else if (e instanceof ApiError && e.status === 401) {
        backToLogin();
      } else {
        setFormError(describeError(e).message);
      }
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
          <Text style={[styles.title, { color: theme.foreground }]}>Two-factor check</Text>
          <Text style={[styles.subtitle, { color: theme.foregroundMuted }]}>
            Enter the 6 digit code from your authenticator app.
          </Text>
        </View>

        <Card>
          {formError ? (
            <Text style={[styles.error, { color: theme.tones.danger.fg }]}>{formError}</Text>
          ) : null}

          <Controller
            control={form.control}
            name="code"
            render={({ field: { onChange, value } }) => (
              <FormField
                label="Authentication code"
                error={form.formState.errors.code?.message}
                required
              >
                <Input
                  value={value}
                  onChangeText={(t) => onChange(t.replace(/\D/g, "").slice(0, 6))}
                  keyboardType="number-pad"
                  maxLength={6}
                  autoFocus
                  placeholder="123456"
                  error={Boolean(form.formState.errors.code)}
                />
              </FormField>
            )}
          />

          <Button
            icon="shield"
            size="lg"
            fullWidth
            label="Verify"
            loading={form.formState.isSubmitting}
            onPress={() => void onSubmit()}
          />
          <Button
            icon="chevronLeft"
            variant="ghost"
            fullWidth
            label="Back to sign in"
            onPress={backToLogin}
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
