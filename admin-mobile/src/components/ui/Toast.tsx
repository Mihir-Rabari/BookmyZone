import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "@/design-system/icons";
import type { Tone } from "@/design-system/patterns/status";
import { radius, spacing, useTheme } from "@/design-system/theme";

interface ToastMessage {
  id: number;
  title: string;
  description?: string;
  tone: Tone;
}

interface ToastContextValue {
  toast: (msg: { title: string; description?: string; tone?: Tone }) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState<ToastMessage | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(1);

  const dismiss = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setCurrent(null);
  }, []);

  const toast = useCallback(
    (msg: { title: string; description?: string; tone?: Tone }) => {
      if (timer.current) clearTimeout(timer.current);
      setCurrent({
        id: seq.current++,
        title: msg.title,
        description: msg.description,
        tone: msg.tone ?? "info",
      });
      timer.current = setTimeout(() => {
        setCurrent(null);
        timer.current = null;
      }, 3600);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const palette = current ? theme.tones[current.tone] : null;
  const iconName =
    current?.tone === "success"
      ? "success"
      : current?.tone === "warning"
        ? "warning"
        : current?.tone === "danger"
          ? "error"
          : "info";

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      {current && palette ? (
        <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 8 }]}>
          <Pressable
            onPress={dismiss}
            accessibilityRole="alert"
            style={[
              styles.toast,
              {
                backgroundColor: palette.bg,
                borderColor: palette.border + "88",
              },
            ]}
          >
            <Icon name={iconName} size={18} color={palette.fg} />
            <View style={styles.textWrap}>
              <Text style={[styles.title, { color: palette.fg }]}>{current.title}</Text>
              {current.description ? (
                <Text style={[styles.desc, { color: palette.fg }]}>{current.description}</Text>
              ) : null}
            </View>
            <Icon name="close" size={16} color={palette.fg} />
          </Pressable>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: spacing.lg,
    right: spacing.lg,
    zIndex: 1000,
  },
  toast: {
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    shadowColor: "#000",
    shadowOpacity: 0.14,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  textWrap: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 14,
    fontWeight: "700",
  },
  desc: {
    fontSize: 13,
    lineHeight: 18,
  },
});
