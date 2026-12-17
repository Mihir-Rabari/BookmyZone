import type { ReactNode } from "react";
import type { IconName } from "@/design-system/icons";

/**
 * Top of every screen: title and one-line description on the left, actions on the right (at most one primary button),
 * optional tabs underneath. A hairline separates the header from the content. The icon prop is accepted for the route
 * registry but no longer drawn: the sidebar already shows it. Actions sit beside the title from the sm breakpoint and drop under it on phones.
 */
export function PageHeader({
  title,
  description,
  actions,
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
    <header className="flex flex-col gap-4 border-b pb-5">
      {breadcrumb ? <div className="text-caption text-foreground-muted">{breadcrumb}</div> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-page-title">{title}</h1>
          {description ? <p className="max-w-3xl text-body text-foreground-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {tabs ? <div>{tabs}</div> : null}
    </header>
  );
}
