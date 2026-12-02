"use client";

import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";
import { Icon } from "@/design-system/icons";
import { THEMES, type ThemePreference } from "./theme-provider";
import { cn } from "@/lib/utils";

const LABELS: Record<ThemePreference, { label: string; icon: "sun" | "moon" | "system" }> = {
  light: { label: "Light", icon: "sun" },
  dark: { label: "Dark", icon: "moon" },
  system: { label: "System", icon: "system" },
};

/** Three-way theme selector (radio group semantics). Preference persists in localStorage. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  // false on the server and first client render, true afterwards: avoids a hydration mismatch.
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  const current = mounted ? (theme ?? "system") : "system";

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={cn("inline-flex rounded-md border bg-surface p-0.5", className)}
    >
      {THEMES.map((t) => (
        <button
          key={t}
          type="button"
          role="radio"
          aria-checked={current === t}
          aria-label={`${LABELS[t].label} theme`}
          title={`${LABELS[t].label} theme`}
          onClick={() => setTheme(t)}
          className={cn(
            "inline-flex h-7 w-7 items-center justify-center rounded-sm text-foreground-muted transition-colors",
            "hover:text-foreground",
            current === t && "bg-surface-muted text-foreground",
          )}
        >
          <Icon name={LABELS[t].icon} size="action" />
        </button>
      ))}
    </div>
  );
}
