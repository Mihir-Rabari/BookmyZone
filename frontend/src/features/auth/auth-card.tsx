import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { ThemeToggle } from "@/design-system/theme/theme-toggle";

export function AuthCard({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <main className="bmz-aurora relative flex min-h-dvh items-center justify-center overflow-hidden bg-background p-4">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <Card className="bmz-card-static relative z-10 flex w-full max-w-sm flex-col gap-5 p-6">
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-2 text-sm font-semibold">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.svg" alt="BookMyZone" className="h-5 w-auto dark:hidden" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-dark.svg" alt="BookMyZone" className="hidden h-5 w-auto dark:block" />
          </span>
          <h1 className="text-xl font-semibold">{title}</h1>
          {description ? <p className="text-sm text-foreground-muted">{description}</p> : null}
        </div>
        {children}
      </Card>
    </main>
  );
}
