import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField, Input, PasswordInput } from "@/components/ui/Input";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { ApiError, describeError, getApiClient } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";

const schema = z.object({
  email: z.string().min(1, "Enter your email").email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
});
type Values = z.infer<typeof schema>;

export default function LoginScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await getApiClient().auth.login(values);
      if (result.status === "mfa_required") {
        qc.setQueryData(queryKeys.session, { kind: "anonymous", mfaRequired: true });
        router.replace("/mfa");
        return;
      }
      if (result.status === "mfa_enrollment_required") {
        qc.setQueryData(queryKeys.session, {
          kind: "anonymous",
          mfaRequired: true,
          mfaEnrollment: true,
        });
        router.replace("/mfa-setup");
        return;
      }
      qc.setQueryData(queryKeys.session, { kind: "authenticated", session: result.session });
      if (result.session.mustChangePassword) router.replace("/change-password");
      else router.replace("/(tabs)");
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        for (const [field, msgs] of Object.entries(e.fieldErrors)) {
          if (field === "email" || field === "password") {
            form.setError(field, { message: msgs[0] });
          }
        }
      }
      setFormError(
        e instanceof ApiError && e.status === 401
          ? "The email or password is not correct."
          : describeError(e).message,
      );
    }
  });

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.flex, { backgroundColor: theme.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brand}>
          <BrandLogo size={60} />
          <Text style={[styles.title, { color: theme.foreground }]}>Book My Zone</Text>
          <Text style={[styles.subtitle, { color: theme.foregroundMuted }]}>
            Sign in with your admin account to run the floor from your phone.
          </Text>
        </View>

        <Card>
          {formError ? (
            <View
              accessibilityRole="alert"
              style={[
                styles.errorBox,
                {
                  backgroundColor: theme.tones.danger.bg,
                  borderColor: theme.tones.danger.border + "66",
                },
              ]}
            >
              <Text style={[styles.errorText, { color: theme.tones.danger.fg }]}>{formError}</Text>
            </View>
          ) : null}

          <Controller
            control={form.control}
            name="email"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField label="Email" error={errors.email?.message} required>
                <Input
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  keyboardType="email-address"
                  placeholder="admin@bookmyzone.in"
                  error={Boolean(errors.email)}
                />
              </FormField>
            )}
          />

          <Controller
            control={form.control}
            name="password"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormField label="Password" error={errors.password?.message} required>
                <PasswordInput
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  autoComplete="password"
                  placeholder="Enter your password"
                  error={Boolean(errors.password)}
                  onSubmitEditing={() => void onSubmit()}
                />
              </FormField>
            )}
          />

          <Button
            icon="signIn"
            size="lg"
            fullWidth
            label="Sign in"
            loading={isSubmitting}
            onPress={() => void onSubmit()}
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
  brand: {
    alignItems: "center",
    gap: 10,
  },
  logo: {
    width: 56,
    height: 56,
    borderRadius: radius.xl,
    alignItems: "center",
    justifyContent: "center",
  },
  logoText: {
    fontSize: 28,
    fontWeight: "800",
  },
  title: {
    fontSize: 24,
    fontWeight: "800",
  },
  subtitle: {
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
    maxWidth: 320,
  },
  errorBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    fontWeight: "500",
    lineHeight: 18,
  },
});
