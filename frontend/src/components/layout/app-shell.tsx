"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Icon } from "@/design-system/icons";
import { ThemeToggle } from "@/design-system/theme/theme-toggle";
import { useSession } from "@/lib/auth/session";
import { Breadcrumbs } from "./breadcrumbs";
import { SidebarBrand, SidebarNav } from "./sidebar";

/** Responsive shell: fixed sidebar >= lg, slide-over navigation below. */
export function AppShell({ children }: { children: ReactNode }) {
  const [navOpen, setNavOpen] = useState(false);
  const { session, venueId, setVenueId, logout } = useSession();
  const venue = session?.venues.find((v) => v.id === venueId);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to main content
      </a>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[var(--p-size-sidebar)] bmz-sidebar flex-col border-r lg:flex">
        <SidebarBrand />
        <div className="flex-1 overflow-y-auto">
          <SidebarNav />
        </div>
      </aside>

      <Dialog open={navOpen} onOpenChange={setNavOpen}>
        <DialogContent side="left" title="Navigation" className="bg-surface">
          <SidebarBrand />
          <SidebarNav onNavigate={() => setNavOpen(false)} />
        </DialogContent>
      </Dialog>

      <div className="lg:pl-[var(--p-size-sidebar)]">
        <header className="sticky top-0 z-20 flex h-[var(--p-size-header)] bmz-header items-center gap-3 border-b px-4">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation" onClick={() => setNavOpen(true)}>
            <Icon name="menu" />
          </Button>
          <div className="min-w-0 flex-1 overflow-hidden">
            <Breadcrumbs />
          </div>
          {session && session.venues.length > 1 ? (
            // A person with access to several venues chooses which one the screens show. Data is scoped by venue id,
            // so switching drops every venue-keyed query (see setVenueId).
            <Select
              aria-label="Venue"
              className="w-44"
              options={session.venues.map((v) => ({ value: v.id, label: v.name }))}
              value={venueId ?? undefined}
              onValueChange={setVenueId}
            />
          ) : venue ? (
            <span className="hidden text-sm text-foreground-muted sm:inline">{venue.name}</span>
          ) : null}
          <ThemeToggle />
          <Button
            variant="ghost"
            size="sm"
            loading={loggingOut}
            onClick={async () => {
              setLoggingOut(true);
              setLogoutError(null);
              try {
                await logout();
              } catch {
                setLogoutError("Sign out failed. You are still signed in. Check your connection and try again.");
                setLoggingOut(false);
              }
            }}
          >
            <Icon name="logout" /> <span className="hidden sm:inline">Sign out</span>
            <span className="sr-only sm:hidden">Sign out</span>
          </Button>
        </header>
        <main id="main-content" tabIndex={-1} className="mx-auto flex max-w-[90rem] flex-col gap-6 p-4 focus:outline-none md:p-6">
          {logoutError ? (
            <div role="alert" data-testid="logout-error" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">{logoutError}</div>
          ) : null}
          {children}
        </main>
      </div>
    </div>
  );
}
