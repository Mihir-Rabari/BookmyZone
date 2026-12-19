import { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { radius, useTheme } from "@/design-system/theme";
import {
  deriveDefaultAppOrigin,
  getDefaultServerConfig,
  getServerConfig,
  resetServerConfig,
  saveServerConfig,
} from "@/lib/config/server";

export function ServerSettingsModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [apiBaseUrl, setApiBaseUrl] = useState(getServerConfig().apiBaseUrl);
  const [appOrigin, setAppOrigin] = useState(getServerConfig().appOrigin);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!visible) return;
    const cfg = getServerConfig();
    setApiBaseUrl(cfg.apiBaseUrl);
    setAppOrigin(cfg.appOrigin);
    setStatus(null);
  }, [visible]);

  const applyPreset = (url: string) => {
    setApiBaseUrl(url);
    setAppOrigin(deriveDefaultAppOrigin(url));
    setStatus(null);
  };

  const testConnection = async () => {
    const clean = apiBaseUrl.trim().replace(/\/+$/, "");
    if (!/^https?:\/\//.test(clean)) {
      setStatus({ ok: false, text: "URL must start with http:// or https://" });
      return;
    }
    setTesting(true);
    setStatus(null);
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${clean}/health/live`, { signal: controller.signal });
      if (res.ok) {
        setStatus({ ok: true, text: `Connected (${res.status}). Backend is reachable.` });
      } else {
        setStatus({ ok: false, text: `Backend replied with HTTP ${res.status}.` });
      }
    } catch (e) {
      setStatus({
        ok: false,
        text: e instanceof Error ? `Cannot reach server: ${e.message}` : "Cannot reach server.",
      });
    } finally {
      clearTimeout(t);
      setTesting(false);
    }
  };

  const save = async () => {
    const cleanUrl = apiBaseUrl.trim().replace(/\/+$/, "");
    const cleanOrigin = appOrigin.trim().replace(/\/+$/, "");
    if (!/^https?:\/\//.test(cleanUrl)) {
      setStatus({ ok: false, text: "API Base URL must start with http:// or https://" });
      return;
    }
    if (cleanOrigin && !/^https?:\/\//.test(cleanOrigin)) {
      setStatus({ ok: false, text: "App Origin must start with http:// or https://" });
      return;
    }
    setSaving(true);
    try {
      await saveServerConfig({ apiBaseUrl: cleanUrl, appOrigin: cleanOrigin || undefined });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    const cfg = await resetServerConfig();
    setApiBaseUrl(cfg.apiBaseUrl);
    setAppOrigin(cfg.appOrigin);
    setStatus({ ok: true, text: "Reset to defaults." });
  };

  const envDefaults = getDefaultServerConfig();
  const hasCustomEnvDefault =
    envDefaults.apiBaseUrl !== "http://localhost:3001" &&
    envDefaults.apiBaseUrl !== "http://10.0.2.2:3001";

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title="Server connection"
      description="Point the app at your BookMyZone backend. Changes persist securely on this device."
      footer={
        <View style={styles.footer}>
          <Button variant="ghost" label="Reset" onPress={() => void reset()} />
          <Button icon="save" label="Save" loading={saving} onPress={() => void save()} />
        </View>
      }
    >
      <View style={styles.presets}>
        {hasCustomEnvDefault ? (
          <Button
            size="sm"
            variant="secondary"
            label="Use .env default"
            onPress={() => {
              setApiBaseUrl(envDefaults.apiBaseUrl);
              setAppOrigin(envDefaults.appOrigin);
              setStatus(null);
            }}
          />
        ) : null}
        <Button
          size="sm"
          variant="secondary"
          label="Android Emu (10.0.2.2)"
          onPress={() => applyPreset("http://10.0.2.2:3001")}
        />
        <Button
          size="sm"
          variant="secondary"
          label="Localhost (3001)"
          onPress={() => applyPreset("http://localhost:3001")}
        />
      </View>

      <FormField
        label="API Base URL"
        help={
          Platform.OS === "android"
            ? "Use http://10.0.2.2:3001 for emulator, or your PC LAN IP for a real phone."
            : "No trailing slash. Example: http://localhost:3001 or https://api.example.com"
        }
        required
      >
        <Input
          value={apiBaseUrl}
          onChangeText={(t) => {
            setApiBaseUrl(t);
            setStatus(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="http://localhost:3001"
        />
      </FormField>

      <FormField
        label="App Origin (CSRF header)"
        help="Sent on mutating requests (POST/PATCH/DELETE). Must match backend TRUSTED_ORIGINS."
      >
        <Input
          value={appOrigin}
          onChangeText={(t) => {
            setAppOrigin(t);
            setStatus(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="http://localhost:3000"
        />
      </FormField>

      <Button
        icon="refresh"
        variant="secondary"
        label="Test connection (/health/live)"
        loading={testing}
        onPress={() => void testConnection()}
      />

      {status ? (
        <View
          style={[
            styles.statusBox,
            {
              backgroundColor: status.ok ? theme.tones.success.bg : theme.tones.danger.bg,
              borderColor: (status.ok ? theme.tones.success.border : theme.tones.danger.border) + "66",
            },
          ]}
        >
          <Text style={[styles.statusText, { color: status.ok ? theme.tones.success.fg : theme.tones.danger.fg }]}>
            {status.text}
          </Text>
        </View>
      ) : null}
    </AppModal>
  );
}

const styles = StyleSheet.create({
  presets: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  statusBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
  },
  statusText: {
    fontSize: 13,
    fontWeight: "600",
  },
  footer: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
  },
});
