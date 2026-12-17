import type { ReactNode } from "react";
import { Icon, type IconName } from "@/design-system/icons";
import type { Tone } from "@/design-system/patterns/status";
import { cn } from "@/lib/utils";

const TONE: Record<Tone, { box: string; icon: IconName }> = {
  neutral: { box: "border-tone-neutral-border bg-tone-neutral-bg text-tone-neutral-fg", icon: "info" },
  info: { box: "border-tone-info-border bg-tone-info-bg text-tone-info-fg", icon: "info" },
  success: { box: "border-tone-success-border bg-tone-success-bg text-tone-success-fg", icon: "success" },
  warning: { box: "border-tone-warning-border bg-tone-warning-bg text-tone-warning-fg", icon: "warning" },
  danger: { box: "border-tone-danger-border bg-tone-danger-bg text-tone-danger-fg", icon: "error" },
  accent: { box: "border-tone-accent-border bg-tone-accent-bg text-tone-accent-fg", icon: "info" },
};

/**
 * Inline message inside a page or form: icon + optional bold title + text + optional action.
 * Use for guidance and non-blocking problems (warning/danger get role="alert"; others role="note").
 * Replaces ad-hoc "tiny helper text" paragraphs: it is always at least 13px.
 */
export function InlineNotice({
  tone = "info",
  title,
  children,
  action,
  icon,
  className,
}: {
  tone?: Tone;
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
  className?: string;
}) {
  const t = TONE[tone];
  return (
    <div
      role={tone === "warning" || tone === "danger" ? "alert" : "note"}
      className={cn("flex items-start gap-3 rounded-lg border px-3.5 py-3 text-body", t.box, className)}
    >
      <Icon name={icon ?? t.icon} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className="opacity-90">{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
