"use client";

import { useId, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/design-system/icons";
import { cn } from "@/lib/utils";
import { Badge } from "./badge";
import { Card } from "./card";

/**
 * A titled panel: icon + title (+ count badge) + description on the left, actions on the right, body below.
 * - collapsible: the header becomes a toggle; `defaultOpen` sets the first state (e.g. open only when count > 0).
 * - count: small number pill beside the title.
 * Bodies should be 16px padded content; for tables pass `flush` so the table meets the card edge.
 */
export function SectionCard({
  title,
  description,
  icon,
  actions,
  count,
  collapsible,
  defaultOpen = true,
  flush,
  className,
  children,
}: {
  title: string;
  description?: string;
  icon?: IconName;
  actions?: ReactNode;
  count?: number;
  collapsible?: boolean;
  defaultOpen?: boolean;
  flush?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const heading = (
    <>
      {icon ? (
        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-text">
          <Icon name={icon} />
        </span>
      ) : null}
      <span className="flex min-w-0 flex-col text-left">
        <span className="flex items-center gap-2">
          <span className="text-section-title">{title}</span>
          {count !== undefined ? <Badge tone="accent">{count}</Badge> : null}
        </span>
        {description ? <span className="text-caption text-foreground-muted">{description}</span> : null}
      </span>
    </>
  );
  return (
    <Card className={cn("overflow-hidden", className)}>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        {collapsible ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen((o) => !o)}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left"
          >
            {heading}
            <Icon name={open ? "chevronUp" : "chevronDown"} className="ml-auto text-foreground-muted" />
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">{heading}</div>
        )}
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      {open ? (
        <div id={bodyId} className={cn("border-t", flush ? "" : "p-4")}>
          {children}
        </div>
      ) : null}
    </Card>
  );
}
