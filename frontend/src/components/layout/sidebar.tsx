"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/design-system/icons";
import { useSession } from "@/lib/auth/session";
import { useOpenAttentionCount } from "@/lib/query/hooks";
import { groupedRoutes } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * Grouped primary navigation. Hides routes the role cannot use (UX only).
 * `collapsed` renders the 68px icon rail: labels become tooltips and accessible names, group labels become hairlines.
 * The active item is a filled green-tinted pill (no side line); hover only changes colour.
 */
export function SidebarNav({ onNavigate, collapsed = false }: { onNavigate?: () => void; collapsed?: boolean }) {
  const pathname = usePathname();
  const { can } = useSession();
  const open = useOpenAttentionCount(can("operations.manage"));
  return (
    <nav aria-label="Primary" className={cn("flex flex-col gap-4 p-3", collapsed && "items-center px-2")}>
      {groupedRoutes().map(({ group, label, routes }) => {
        const visible = routes.filter((r) => can(r.permission));
        if (visible.length === 0) return null;
        return (
          <div key={group} className={cn("flex flex-col gap-0.5", collapsed && "w-full items-center border-t pt-3 first:border-t-0 first:pt-0")}>
            {collapsed ? null : <h2 className="px-2.5 pb-1 text-eyebrow text-foreground-subtle">{label}</h2>}
            <ul className={cn("flex flex-col gap-0.5", collapsed && "items-center")}>
              {visible.map((r) => {
                const active = pathname === r.path || pathname.startsWith(`${r.path}/`);
                const count = r.path === "/attention" && open.data ? open.data : 0;
                return (
                  <li key={r.path}>
                    <Link
                      href={r.path}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      aria-label={collapsed ? r.title : undefined}
                      title={collapsed ? r.title : undefined}
                      className={cn(
                        "relative flex h-9 items-center gap-2.5 rounded-lg text-body font-medium text-foreground-muted hover:bg-surface-muted hover:text-foreground motion-reduce:transition-none",
                        collapsed ? "w-10 justify-center" : "px-2.5",
                        active && "bg-primary-subtle text-primary-text hover:bg-primary-subtle hover:text-primary-text",
                      )}
                    >
                      <Icon name={r.icon} />
                      {collapsed ? null : r.title}
                      {count ? (
                        collapsed ? (
                          <span aria-label={`${count} open`} className="absolute right-1 top-1 size-2 rounded-full bg-danger" />
                        ) : (
                          <span aria-label={`${count} open`} className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full border border-tone-danger-border bg-tone-danger-bg px-1.5 text-caption font-semibold text-tone-danger-fg">
                            {count}
                          </span>
                        )
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

export function SidebarBrand({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <Link href="/overview" aria-label="BookMyZone overview" className="flex h-[var(--p-size-header)] shrink-0 items-center justify-center border-b px-4">
      {collapsed ? (
        <span aria-hidden="true" className="bmz-logo inline-flex size-8 items-center justify-center rounded-lg font-display text-body font-bold text-primary-foreground">B</span>
      ) : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="BookMyZone" className="block h-5 w-auto dark:hidden" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-dark.svg" alt="BookMyZone" className="hidden h-5 w-auto dark:block" />
        </>
      )}
    </Link>
  );
}
