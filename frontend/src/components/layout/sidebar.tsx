"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/design-system/icons";
import { useSession } from "@/lib/auth/session";
import { groupedRoutes } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** Grouped primary navigation. Hides routes the role cannot use (UX only). */
export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { can } = useSession();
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
                        "flex h-9 items-center gap-2 rounded-md px-2 text-sm text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground",
                        active && "bg-primary-subtle font-medium text-foreground",
                      )}
                    >
                      <Icon name={r.icon} className={cn(active && "text-primary-text")} />
                      {r.title}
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
    <Link href="/overview" className="flex h-[var(--p-size-header)] items-center gap-2 border-b px-4 font-semibold">
      <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm bg-primary" />
      BookMyZone
      <span className="text-xs font-normal text-foreground-subtle">Admin</span>
    </Link>
  );
}
