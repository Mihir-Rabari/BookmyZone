import { useMemo } from "react";
import { useColorScheme } from "react-native";
import type { Tone } from "./patterns/status";

export interface TonePalette {
  bg: string;
  fg: string;
  border: string;
}

export interface ThemeColors {
  isDark: boolean;
  background: string;
  surface: string;
  surfaceMuted: string;
  overlay: string;
  foreground: string;
  foregroundMuted: string;
  foregroundSubtle: string;
  border: string;
  borderStrong: string;
  ring: string;
  primary: string;
  primaryHover: string;
  primaryForeground: string;
  primarySubtle: string;
  primaryText: string;
  danger: string;
  dangerForeground: string;
  tones: Record<Tone, TonePalette>;
}

/** Exact color tokens from frontend/src/styles/tokens.css */
export const LIGHT_COLORS: ThemeColors = {
  isDark: false,
  background: "#F7F9F8",
  surface: "#FFFFFF",
  surfaceMuted: "#F0F3F1",
  overlay: "rgba(18, 24, 22, 0.55)",
  foreground: "#121816",
  foregroundMuted: "#49534E",
  foregroundSubtle: "#68726C",
  border: "#E1E6E3",
  borderStrong: "#98A19C",
  ring: "#1D4FA8",
  primary: "#16A34A",
  primaryHover: "#12873E",
  primaryForeground: "#04140A",
  primarySubtle: "#E7F6EC",
  primaryText: "#0B6B34",
  danger: "#C62828",
  dangerForeground: "#FFFFFF",
  tones: {
    neutral: { bg: "#F0F3F1", fg: "#29322E", border: "#CBD2CE" },
    success: { bg: "#DCF5E6", fg: "#0B6B34", border: "#0B6B34" },
    warning: { bg: "#FCEFCB", fg: "#8A5A00", border: "#8A5A00" },
    danger: { bg: "#FBDEDE", fg: "#A61E1E", border: "#A61E1E" },
    info: { bg: "#DDEBFF", fg: "#1D4FA8", border: "#1D4FA8" },
    accent: { bg: "#EBE3FF", fg: "#5B3BB0", border: "#5B3BB0" },
  },
};

export const DARK_COLORS: ThemeColors = {
  isDark: true,
  background: "#0B0F0D",
  surface: "#121816",
  surfaceMuted: "#1B2320",
  overlay: "rgba(0, 0, 0, 0.72)",
  foreground: "#F7F9F8",
  foregroundMuted: "#CBD2CE",
  foregroundSubtle: "#98A19C",
  border: "#29322E",
  borderStrong: "#68726C",
  ring: "#8DB8FF",
  primary: "#3DDC84",
  primaryHover: "#62E69D",
  primaryForeground: "#04140A",
  primarySubtle: "#12291D",
  primaryText: "#3DDC84",
  danger: "#F26B6B",
  dangerForeground: "#0B0F0D",
  tones: {
    neutral: { bg: "#1B2320", fg: "#E1E6E3", border: "#49534E" },
    success: { bg: "#0A2A18", fg: "#7BE3A3", border: "#7BE3A3" },
    warning: { bg: "#2E2005", fg: "#F5CE6B", border: "#F5CE6B" },
    danger: { bg: "#331010", fg: "#FF9A9A", border: "#FF9A9A" },
    info: { bg: "#0F1F3D", fg: "#8DB8FF", border: "#8DB8FF" },
    accent: { bg: "#1F1440", fg: "#BBA4FF", border: "#BBA4FF" },
  },
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const radius = {
  sm: 6,
  md: 10,
  lg: 12,
  xl: 16,
  xxl: 20,
  full: 9999,
} as const;

export function useTheme(): ThemeColors {
  const scheme = useColorScheme();
  return useMemo(() => (scheme === "dark" ? DARK_COLORS : LIGHT_COLORS), [scheme]);
}
