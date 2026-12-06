"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/design-system/icons";
import { badgeVariants } from "./badge";
import { cn } from "@/lib/utils";

export interface ToastInput {
  title: string;
  description?: string;
  tone?: "success" | "danger" | "info" | "warning";
}
interface ToastItem extends ToastInput {
  id: number;
}

const ToastContext = createContext<{ toast: (t: ToastInput) => void } | null>(null);

/** Never use a toast as the only confirmation of a payment or booking. Show server state. */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

const ICONS = { success: "success", danger: "error", info: "info", warning: "warning" } as const;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const toast = useCallback(
    (t: ToastInput) => {
      const id = next.current++;
      setItems((l) => [...l, { ...t, id }]);
      window.setTimeout(() => dismiss(id), 6000);
    },
    [dismiss],
  );
  const value = useMemo(() => ({ toast }), [toast]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="region"
        aria-label="Notifications"
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role="status"
            className={cn(
              "bmz-toast pointer-events-auto flex items-start gap-2 rounded-md border bg-surface p-3 shadow-[var(--cmp-popover-shadow)]",
            )}
          >
            <span className={cn(badgeVariants({ tone: t.tone ?? "info" }), "mt-0.5 p-1")}>
              <Icon name={ICONS[t.tone ?? "info"]} />
            </span>
            <div className="flex-1">
              <p className="text-sm font-medium">{t.title}</p>
              {t.description ? <p className="text-xs text-foreground-muted">{t.description}</p> : null}
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              className="text-foreground-muted hover:text-foreground"
              onClick={() => dismiss(t.id)}
            >
              <Icon name="close" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
