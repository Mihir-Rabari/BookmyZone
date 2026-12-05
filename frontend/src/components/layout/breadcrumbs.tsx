"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_GROUP_LABELS, findRoute } from "@/lib/routes";

export function Breadcrumbs() {
  const pathname = usePathname();
  const route = findRoute(pathname);
  if (!route) return null;
  const rest = pathname.slice(route.path.length).split("/").filter(Boolean);
  const crumbs: { label: string; href?: string }[] = [
    { label: NAV_GROUP_LABELS[route.group] },
    { label: route.title, href: rest.length ? route.path : undefined },
    ...rest.map((seg) => ({ label: seg === "new" ? "New" : "Details" })),
  ];
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex items-center gap-1.5 text-sm text-foreground-muted">
        {crumbs.map((c, i) => (
          <li key={`${c.label}-${i}`} className="flex items-center gap-1.5">
            {i > 0 ? <span aria-hidden="true">/</span> : null}
            {c.href ? (
              <Link href={c.href} className="hover:text-foreground">{c.label}</Link>
            ) : (
              <span aria-current={i === crumbs.length - 1 ? "page" : undefined} className={i === crumbs.length - 1 ? "text-foreground" : undefined}>
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
