import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { ApiError, describeError, getApiClient } from "@/lib/api";
import { setStepUpHandler } from "@/lib/auth/step-up";

/**
 * Global TOTP step-up verification modal. When any sensitive API call returns
 * 401 MFA_REQUIRED with reason "step_up_required", this prompts once and replays the call.
 */
export function StepUpModal() {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const settle = useRef<((ok: boolean) => void) | null>(null);

  useEffect(
    () =>
      setStepUpHandler(
        () =>
          new Promise<boolean>((resolve) => {
            settle.current = resolve;
            setCode("");
            setError(null);
            setOpen(true);
          }),
      ),
    [],
  );

  const finish = useCallback((ok: boolean) => {
    setOpen(false);
    settle.current?.(ok);
    settle.current = null;
  }, []);

  const submit = async () => {
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6 digit code.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await getApiClient().auth.verifyMfa({ code });
      finish(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === "INVALID_CODE") {
        setError("That code is not correct. Use the current code from your authenticator app.");
      } else {
        setError(describeError(err).message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppModal
      visible={open}
      onClose={() => finish(false)}
      title="Confirm it is you"
      description="This action needs a fresh authenticator code. Your changes are kept and will continue right after."
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Cancel" onPress={() => finish(false)} />
          <Button icon="shield" label="Verify and continue" loading={busy} onPress={() => void submit()} />
        </View>
      }
    >
      <FormField
        label="Authentication code"
        help="The 6 digit code from your authenticator app."
        error={error ?? undefined}
        required
      >
        <Input
          value={code}
          onChangeText={(t) => {
            setCode(t.replace(/\D/g, "").slice(0, 6));
            setError(null);
          }}
          keyboardType="number-pad"
          maxLength={6}
          autoFocus
          placeholder="123456"
        />
      </FormField>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  footer: {
    flexDirection: "row",
    gap: 10,
  },
});
