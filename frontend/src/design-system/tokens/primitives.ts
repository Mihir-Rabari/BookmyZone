/**
 * PRIMITIVE tokens: the only place raw color values may live.
 *
 * VERIFIED: color.brand.light (#16A34A) and color.brand.dark (#3DDC84).
 * PROVISIONAL: everything else. Figma extraction has not been verified, so no
 * value here claims Figma fidelity. See DECISIONS.md (D-003).
 */
export const verifiedPrimitives = ["color.brand.light", "color.brand.dark"] as const;

export const primitives: Record<string, string> = {
  // Brand accents (verified by the product brief)
  "color.brand.light": "#16A34A",
  "color.brand.dark": "#3DDC84",
  "color.brand.lightHover": "#12873E", // PROVISIONAL
  "color.brand.darkHover": "#62E69D", // PROVISIONAL
  "color.brand.lightText": "#0B6B34", // PROVISIONAL, accessible green text on white
  "color.brand.onBrand": "#04140A", // PROVISIONAL, near-black text on accent fills
  "color.brand.lightSubtle": "#E7F6EC", // PROVISIONAL
  "color.brand.darkSubtle": "#12291D", // PROVISIONAL

  // Neutrals (PROVISIONAL)
  "color.white": "#FFFFFF",
  "color.neutral.50": "#F7F9F8",
  "color.neutral.100": "#F0F3F1",
  "color.neutral.200": "#E1E6E3",
  "color.neutral.300": "#CBD2CE",
  "color.neutral.400": "#98A19C",
  "color.neutral.500": "#68726C",
  "color.neutral.600": "#49534E",
  "color.neutral.700": "#29322E",
  "color.neutral.800": "#1B2320",
  "color.neutral.900": "#121816",
  "color.neutral.950": "#0B0F0D",

  // Status hues (PROVISIONAL)
  "color.green.100": "#DCF5E6",
  "color.green.700": "#0B6B34",
  "color.green.300": "#7BE3A3",
  "color.green.950": "#0A2A18",
  "color.amber.100": "#FCEFCB",
  "color.amber.700": "#8A5A00",
  "color.amber.300": "#F5CE6B",
  "color.amber.950": "#2E2005",
  "color.red.100": "#FBDEDE",
  "color.red.600": "#C62828",
  "color.red.700": "#A61E1E",
  "color.red.300": "#FF9A9A",
  "color.red.400": "#F26B6B",
  "color.red.950": "#331010",
  "color.blue.100": "#DDEBFF",
  "color.blue.700": "#1D4FA8",
  "color.blue.300": "#8DB8FF",
  "color.blue.950": "#0F1F3D",
  "color.violet.100": "#EBE3FF",
  "color.violet.700": "#5B3BB0",
  "color.violet.300": "#BBA4FF",
  "color.violet.950": "#1F1440",

  // Chart palette (PROVISIONAL)
  "color.chart.1": "#16A34A",
  "color.chart.2": "#2F6FDB",
  "color.chart.3": "#D98E04",
  "color.chart.4": "#8B5CF6",
  "color.chart.5": "#DC4C4C",
  "color.chart.6": "#4B525D",
  "color.chart.1Dark": "#3DDC84",
  "color.chart.2Dark": "#6FA3FF",
  "color.chart.3Dark": "#F5B83D",
  "color.chart.4Dark": "#B79BFF",
  "color.chart.5Dark": "#FF7A7A",
  "color.chart.6Dark": "#9AA1AB",

  // Typography: next/font variables (Figtree body, Bricolage Grotesque display, JetBrains Mono) with system fallbacks
  "font.family.sans":
    'var(--font-body), ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Helvetica Neue", sans-serif',
  "font.family.display":
    'var(--font-display), var(--font-body), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
  "font.family.mono":
    'var(--font-mono-face), ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
  "font.size.xs": "0.75rem",
  "font.size.sm": "0.875rem",
  "font.size.base": "1rem",
  "font.size.lg": "1.125rem",
  "font.size.xl": "1.25rem",
  "font.size.2xl": "1.5rem",
  "font.size.3xl": "1.875rem",
  "font.weight.regular": "400",
  "font.weight.medium": "500",
  "font.weight.semibold": "600",

  // Spacing (PROVISIONAL)
  "space.unit": "0.25rem",

  // Radius (PROVISIONAL)
  "radius.sm": "0.25rem",
  "radius.md": "0.5rem",
  "radius.lg": "0.75rem",
  "radius.xl": "1rem",
  "radius.full": "9999px",

  // Shadows (PROVISIONAL)
  "shadow.sm": "0 1px 2px 0 rgb(0 0 0 / 0.06)",
  "shadow.md": "0 4px 12px -2px rgb(0 0 0 / 0.12)",
  "shadow.lg": "0 12px 32px -8px rgb(0 0 0 / 0.24)",

  // Motion (PROVISIONAL)
  "motion.duration.fast": "120ms",
  "motion.duration.base": "200ms",
  "motion.duration.slow": "320ms",
  "motion.ease.standard": "cubic-bezier(0.2, 0, 0, 1)",

  // Layout (PROVISIONAL)
  "size.sidebar": "15rem",
  "size.sidebar.rail": "4.25rem",
  "size.header": "3.5rem",
  "size.control.sm": "2rem",
  "size.control.md": "2.5rem",
  "size.control.lg": "2.75rem",
};
