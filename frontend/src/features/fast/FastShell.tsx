"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/design-system/icons";
import { useBarOrders } from "@/features/bar/hooks";
import { BookingHrefContext } from "@/lib/booking-href";
import { useSession, useVenue } from "@/lib/auth/session";
import { useAttentionCases } from "@/lib/query/hooks";
import { cn } from "@/lib/utils";

const TABS: { href: string; label: string; icon: IconName; badge?: "attention" | "bar" }[] = [
  { href: "/fast", label: "Home", icon: "liveFloor" },
  { href: "/fast/bookings", label: "Bookings", icon: "bookings" },
  { href: "/fast/attention", label: "Attention", icon: "attention", badge: "attention" },
  { href: "/fast/bar", label: "Bar", icon: "bar", badge: "bar" },
];

const fastBookingHref = (id: string) => `/fast/bookings/${id}`;

/**
 * Phone shell: a slim top bar (venue, full admin link, sign out) and a thumb-reach bottom tab bar with live counts.
 * Content is one column, capped at 40rem so it also reads well on a tablet.
 */
export function FastShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const venue = useVenue();
  const { logout } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  // The new-booking flow is full screen: back arrow instead of the tab bar, so the Start button is never covered.
  const flow = pathname.startsWith("/fast/new");
  const attention = useAttentionCases({ state: "open", limit: 100 });
  const orders = useBarOrders("open");
  const counts = { attention: attention.data?.items.length ?? 0, bar: orders.data?.items.length ?? 0 };

  return (
    <BookingHrefContext.Provider value={fastBookingHref}>
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b bg-surface px-4">
        {flow ? (
          <div className="flex min-w-0 items-center gap-1">
            <Link href="/fast" aria-label="Back to fast home" className="inline-flex size-10 items-center justify-center rounded-lg hover:bg-surface-muted"><Icon name="chevronLeft" /></Link>
            <span className="text-section-title">New booking</span>
          </div>
        ) : (
        <div className="flex min-w-0 items-center gap-2">
          <span aria-hidden="true" className="bmz-logo inline-flex size-8 shrink-0 items-center justify-center rounded-lg font-display text-body font-bold text-primary-foreground">B</span>
          <span className="truncate text-body font-semibold">{venue.name}</span>
        </div>
        )}
        <div className="flex shrink-0 items-center gap-1">
          <Link href="/overview" className="inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-caption text-foreground-muted hover:bg-surface-muted hover:text-foreground">
            <Icon name="open" size="inline" /> Full admin
          </Link>
          <button
            type="button"
            aria-label="Sign out"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void logout("/login?next=%2Ffast").catch(() => setSigningOut(false));
            }}
            className="inline-flex size-10 items-center justify-center rounded-lg text-foreground-muted hover:bg-surface-muted hover:text-foreground"
          >
            <Icon name="logout" />
          </button>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className={`mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 pt-4 ${flow ? "pb-6" : "pb-28"} focus:outline-none`}>
        {children}
      </main>

      {flow ? null : (
      <nav aria-label="Fast navigation" className="fixed inset-x-0 bottom-0 z-40 border-t bg-surface pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto grid max-w-xl grid-cols-4">
          {TABS.map((t) => {
            const active = t.href === "/fast" ? pathname === "/fast" : pathname.startsWith(t.href);
            const count = t.badge ? counts[t.badge] : 0;
            return (
              <li key={t.href}>
                <Link
                  href={t.href}
                  aria-current={active ? "page" : undefined}
                  className={cn("relative flex h-16 flex-col items-center justify-center gap-1 text-caption font-medium", active ? "text-primary-text" : "text-foreground-muted hover:text-foreground")}
                >
                  <span className={cn("relative flex h-7 w-12 items-center justify-center rounded-full", active && "bg-primary-subtle")}>
                    <Icon name={t.icon} />
                    {count > 0 ? (
                      <span aria-label={`${count} waiting`} className={cn("absolute -right-0.5 -top-1 min-w-5 rounded-full px-1 text-center text-caption font-semibold leading-5", t.badge === "attention" ? "bg-danger text-danger-foreground" : "bg-primary text-primary-foreground")}>
                        {count > 99 ? "99+" : count}
                      </span>
                    ) : null}
                  </span>
                  {t.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      )}
    </div>
    </BookingHrefContext.Provider>
  );
}
