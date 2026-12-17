"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Icon } from "@/design-system/icons";
import { ThemeToggle } from "@/design-system/theme/theme-toggle";
import { useSession } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { Breadcrumbs } from "./breadcrumbs";
import { SidebarBrand, SidebarNav } from "./sidebar";
import { useSidebarCollapsed } from "./sidebar-state";

const initials = (name: string | undefined) =>
  (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";

/**
 * Responsive shell: fixed sidebar >= lg (collapsible to an icon rail, remembered in localStorage),
 * left drawer below lg. Topbar: menu button, breadcrumbs, venue switcher, theme toggle, avatar and sign out.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const { session, venueId, setVenueId, logout } = useSession();
  const venue = session?.venues.find((v) => v.id === venueId);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const userName = session?.user?.name;

  const signOut = async () => {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await logout();
    } catch {
      setLogoutError("Sign out failed. You are still signed in. Check your connection and try again.");
      setLoggingOut(false);
    }
  };

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to main content
      </a>
      <aside
        data-collapsed={collapsed}
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden bmz-sidebar flex-col border-r lg:flex",
          collapsed ? "w-[var(--p-size-sidebar-rail)]" : "w-[var(--p-size-sidebar)]",
        )}
      >
        <SidebarBrand collapsed={collapsed} />
        <div className="flex-1 overflow-y-auto overflow-x-hidden">
          <SidebarNav collapsed={collapsed} />
        </div>
        <div className={cn("border-t p-2", collapsed && "flex justify-center")}>
          {collapsed ? (
            <Button variant="ghost" size="icon" aria-label="Expand sidebar" className="text-foreground-muted" onClick={() => setCollapsed(false)}>
              <Icon name="chevronRight" />
            </Button>
          ) : (
            <Button icon="chevronLeft" variant="ghost" size="sm" aria-label="Collapse sidebar" className="w-full justify-start text-foreground-muted" onClick={() => setCollapsed(true)}>
              Collapse
            </Button>
          )}
        </div>
      </aside>

      <Dialog open={navOpen} onOpenChange={setNavOpen}>
        <DialogContent side="left" title="Navigation" className="bg-surface">
          <SidebarBrand />
          <div className="flex-1 overflow-y-auto">
            <SidebarNav onNavigate={() => setNavOpen(false)} />
          </div>
        </DialogContent>
      </Dialog>

      <div className={cn("transition-[padding] duration-200", collapsed ? "lg:pl-[var(--p-size-sidebar-rail)]" : "lg:pl-[var(--p-size-sidebar)]")}>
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
              className="h-9 w-44 border-tone-accent-border bg-primary-subtle font-medium"
              options={session.venues.map((v) => ({ value: v.id, label: v.name }))}
              value={venueId ?? undefined}
              onValueChange={setVenueId}
            />
          ) : venue ? (
            <span className="hidden items-center gap-2 rounded-full border border-tone-accent-border bg-primary-subtle px-3 py-1 text-body font-medium text-primary-text sm:inline-flex">
              <Icon name="inventory" size="inline" />
              {venue.name}
            </span>
          ) : null}
          <ThemeToggle />
          <span
            aria-hidden="true"
            title={userName ?? "Signed in"}
            className="hidden size-9 shrink-0 items-center justify-center rounded-full border bg-surface-muted text-caption font-semibold sm:inline-flex"
          >
            {initials(userName)}
          </span>
          <Button icon="logout" variant="ghost" size="sm" loading={loggingOut} onClick={() => void signOut()}>
            <span className="hidden sm:inline">Sign out</span>
            <span className="sr-only sm:hidden">Sign out</span>
          </Button>
        </header>
        <main id="main-content" tabIndex={-1} className="mx-auto flex max-w-[90rem] flex-col gap-6 p-4 focus:outline-none md:p-6">
          {logoutError ? (
            <div role="alert" data-testid="logout-error" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-body text-tone-warning-fg">{logoutError}</div>
          ) : null}
          {children}
        </main>
      </div>
    </div>
  );
}
