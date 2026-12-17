import type { ReactNode } from "react";
import { Icon, type IconName } from "@/design-system/icons";

/**
 * Top of every screen: optional breadcrumb line, icon tile + page title + one-line description on the left,
 * primary actions on the right (at most one primary button), optional tabs/segmented control underneath.
 * Titles use the display face; descriptions are 14px muted and should fit one line.
 */
export function PageHeader({
  title,
  description,
  actions,
  icon,
  breadcrumb,
  tabs,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  icon?: IconName;
  breadcrumb?: ReactNode;
  tabs?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3">
      {breadcrumb ? <div className="text-caption text-foreground-muted">{breadcrumb}</div> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3.5">
          {icon ? (
            <span className="hidden size-11 shrink-0 items-center justify-center rounded-xl border border-tone-accent-border bg-primary-subtle text-primary-text sm:inline-flex">
              <Icon name={icon} size="metric" />
            </span>
          ) : null}
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 className="text-page-title">{title}</h1>
            {description ? <p className="text-body text-foreground-muted">{description}</p> : null}
          </div>
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {tabs ? <div>{tabs}</div> : null}
    </header>
  );
}
