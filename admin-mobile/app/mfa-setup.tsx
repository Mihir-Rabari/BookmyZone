import { useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField, Input, PasswordInput } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { QrMatrix } from "@/features/auth/QrMatrix";
import { describeError, getApiClient } from "@/lib/api";
import { cookieJar } from "@/lib/api/cookie-jar";
import { ANONYMOUS } from "@/lib/auth/session";
import { queryKeys } from "@/lib/query/keys";

function secretOf(uri: string): string {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

export default function MfaSetupScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const qc = useQueryClient();
  const { toast } = useToast();

  const [step, setStep] = useState<"password" | "scan">("password");
  const [password, setPassword] = useState("");
  const [uri, setUri] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const startEnrollment = async () => {
    if (!password) {
      setError("Enter your password");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await getApiClient().auth.enableMfa({ password });
      setUri(res.totpURI);
      setBackupCodes(res.backupCodes);
      setStep("scan");
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6 digit code");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await getApiClient().auth.verifyMfa({ code });
      qc.setQueryData(queryKeys.session, { kind: "authenticated", session });
      toast({ title: "Authenticator app is on", description: "Keep your backup codes safe.", tone: "success" });
      router.replace("/(tabs)");
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const backToLogin = () => {
    void cookieJar.clear();
    qc.setQueryData(queryKeys.session, ANONYMOUS);
    router.replace("/login");
  };

  const secret = secretOf(uri);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={[styles.flex, { backgroundColor: theme.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingTop: insets.top + 28, paddingBottom: insets.bottom + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Text style={[styles.title, { color: theme.foreground }]}>Set up authenticator app</Text>
          <Text style={[styles.subtitle, { color: theme.foregroundMuted }]}>
            Required before accessing Book My Zone admin operations.
          </Text>
        </View>

        <Card>
          {error ? (
            <View style={[styles.errorBox, { backgroundColor: theme.tones.danger.bg, borderColor: theme.tones.danger.border + "66" }]}>
              <Text style={[styles.errorText, { color: theme.tones.danger.fg }]}>{error}</Text>
            </View>
          ) : null}

          {step === "password" ? (
            <>
              <FormField label="Current password" help="Needed to confirm it is you." required>
                <PasswordInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Enter your password"
                />
              </FormField>
              <Button icon="shield" size="lg" fullWidth label="Continue" loading={busy} onPress={() => void startEnrollment()} />
            </>
          ) : (
            <>
              <Text style={[styles.body, { color: theme.foreground }]}>
                Scan this QR code with Google Authenticator, Authy, or 1Password, then enter the 6 digit code.
              </Text>
              <QrMatrix value={uri} size={196} />
              {secret ? (
                <View style={[styles.secretBox, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
                  <Text style={[styles.secretLabel, { color: theme.foregroundSubtle }]}>Setup key</Text>
                  <Text selectable style={[styles.secretValue, { color: theme.foreground }]}>
                    {secret}
                  </Text>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="copy"
                    label="Copy key"
                    onPress={() => {
                      void Clipboard.setStringAsync(secret);
                      toast({ title: "Setup key copied", tone: "info" });
                    }}
                  />
                </View>
              ) : null}

              {backupCodes.length > 0 ? (
                <View style={[styles.backupBox, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
                  <Text style={[styles.backupTitle, { color: theme.foreground }]}>Backup codes</Text>
                  <Text style={[styles.backupHint, { color: theme.foregroundMuted }]}>
                    Each code works once if you lose your device. Shown only now.
                  </Text>
                  <View style={styles.backupGrid}>
                    {backupCodes.map((c) => (
                      <Text key={c} selectable style={[styles.backupCode, { color: theme.foreground }]}>
                        {c}
                      </Text>
                    ))}
                  </View>
                </View>
              ) : null}

              <FormField label="Authentication code" required>
                <Input
                  value={code}
                  onChangeText={(t) => setCode(t.replace(/\D/g, "").slice(0, 6))}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="123456"
                />
              </FormField>
              <Button icon="shield" size="lg" fullWidth label="Verify and turn on" loading={busy} onPress={() => void verify()} />
            </>
          )}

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
    fontSize: 22,
    fontWeight: "800",
    textAlign: "center",
  },
  subtitle: {
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
  },
  errorBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    fontWeight: "500",
  },
  secretBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
    gap: 8,
    alignItems: "flex-start",
  },
  secretLabel: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  secretValue: {
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  backupBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  backupTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  backupHint: {
    fontSize: 12,
    lineHeight: 17,
  },
  backupGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  backupCode: {
    width: "46%",
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});
