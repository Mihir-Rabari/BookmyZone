"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/design-system/icons";
import { useSession } from "@/lib/auth/session";
import { useOpenAttentionCount } from "@/lib/query/hooks";
import { groupedRoutes } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** Grouped primary navigation. Hides routes the role cannot use (UX only). */
export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { can } = useSession();
  const open = useOpenAttentionCount(can("operations.manage"));
  return (
    <nav aria-label="Primary" className="flex flex-col gap-5 p-3">
      {groupedRoutes().map(({ group, label, routes }) => {
        const visible = routes.filter((r) => can(r.permission));
        if (visible.length === 0) return null;
        return (
          <div key={group} className="flex flex-col gap-1">
            <h2 className="px-2 text-xs font-medium uppercase tracking-wide text-foreground-subtle">{label}</h2>
            <ul className="flex flex-col gap-0.5">
              {visible.map((r) => {
                const active = pathname === r.path || pathname.startsWith(`${r.path}/`);
                return (
                  <li key={r.path}>
                    <Link
                      href={r.path}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group relative flex h-9 items-center gap-2 rounded-md px-2 text-sm text-foreground-muted hover:translate-x-0.5 hover:bg-surface-muted hover:text-foreground",
                        active && "bmz-nav-active bg-primary-subtle font-medium text-foreground",
                      )}
                    >
                      <Icon name={r.icon} className={cn("transition-transform duration-300 group-hover:scale-110", active && "text-primary-text")} />
                      {r.title}
                      {r.path === "/attention" && open.data ? (
                        <span aria-label={`${open.data} open`} className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full border border-tone-danger-border bg-tone-danger-bg px-1.5 text-xs font-medium text-tone-danger-fg">
                          {open.data}
                        </span>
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

export function SidebarBrand() {
  return (
    <Link href="/overview" className="flex h-[var(--p-size-header)] items-center justify-center border-b px-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.svg" alt="BookMyZone" className="block h-5 w-auto dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-dark.svg" alt="BookMyZone" className="hidden h-5 w-auto dark:block" />
    </Link>
  );
}
