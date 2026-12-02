import type { SemanticValue } from "./types";

const s = (light: string, dark: string): SemanticValue => ({ light, dark });

/**
 * SEMANTIC roles. Values must reference primitives. Feature code uses only these
 * roles (through Tailwind utilities or CSS variables), never primitives or hex.
 * Mapping choices are PROVISIONAL.
 */
export const semantic: Record<string, SemanticValue> = {
  background: s("{color.neutral.50}", "{color.neutral.950}"),
  surface: s("{color.white}", "{color.neutral.900}"),
  "surface-muted": s("{color.neutral.100}", "{color.neutral.800}"),
  overlay: s("{color.neutral.900}", "{color.neutral.950}"),
  foreground: s("{color.neutral.900}", "{color.neutral.50}"),
  "foreground-muted": s("{color.neutral.600}", "{color.neutral.300}"),
  "foreground-subtle": s("{color.neutral.500}", "{color.neutral.400}"),
  border: s("{color.neutral.200}", "{color.neutral.700}"),
  "border-strong": s("{color.neutral.400}", "{color.neutral.500}"),
  ring: s("{color.blue.700}", "{color.blue.300}"),

  primary: s("{color.brand.light}", "{color.brand.dark}"),
  "primary-hover": s("{color.brand.lightHover}", "{color.brand.darkHover}"),
  "primary-foreground": s("{color.brand.onBrand}", "{color.brand.onBrand}"),
  "primary-subtle": s("{color.brand.lightSubtle}", "{color.brand.darkSubtle}"),
  "primary-text": s("{color.brand.lightText}", "{color.brand.dark}"),

  danger: s("{color.red.600}", "{color.red.400}"),
  "danger-foreground": s("{color.white}", "{color.neutral.950}"),

  "tone-neutral-bg": s("{color.neutral.100}", "{color.neutral.800}"),
  "tone-neutral-fg": s("{color.neutral.700}", "{color.neutral.200}"),
  "tone-neutral-border": s("{color.neutral.300}", "{color.neutral.600}"),
  "tone-success-bg": s("{color.green.100}", "{color.green.950}"),
  "tone-success-fg": s("{color.green.700}", "{color.green.300}"),
  "tone-success-border": s("{color.green.700}", "{color.green.300}"),
  "tone-warning-bg": s("{color.amber.100}", "{color.amber.950}"),
  "tone-warning-fg": s("{color.amber.700}", "{color.amber.300}"),
  "tone-warning-border": s("{color.amber.700}", "{color.amber.300}"),
  "tone-danger-bg": s("{color.red.100}", "{color.red.950}"),
  "tone-danger-fg": s("{color.red.700}", "{color.red.300}"),
  "tone-danger-border": s("{color.red.700}", "{color.red.300}"),
  "tone-info-bg": s("{color.blue.100}", "{color.blue.950}"),
  "tone-info-fg": s("{color.blue.700}", "{color.blue.300}"),
  "tone-info-border": s("{color.blue.700}", "{color.blue.300}"),
  "tone-accent-bg": s("{color.violet.100}", "{color.violet.950}"),
  "tone-accent-fg": s("{color.violet.700}", "{color.violet.300}"),
  "tone-accent-border": s("{color.violet.700}", "{color.violet.300}"),

  "chart-1": s("{color.chart.1}", "{color.chart.1Dark}"),
  "chart-2": s("{color.chart.2}", "{color.chart.2Dark}"),
  "chart-3": s("{color.chart.3}", "{color.chart.3Dark}"),
  "chart-4": s("{color.chart.4}", "{color.chart.4Dark}"),
  "chart-5": s("{color.chart.5}", "{color.chart.5Dark}"),
  "chart-6": s("{color.chart.6}", "{color.chart.6Dark}"),
};
