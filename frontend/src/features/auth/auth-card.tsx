import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { ThemeToggle } from "@/design-system/theme/theme-toggle";

export function AuthCard({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <Card className="flex w-full max-w-sm flex-col gap-5 p-6">
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-2 text-sm font-semibold">
            <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm bg-primary" />
            BookMyZone Admin
          </span>
          <h1 className="text-xl font-semibold">{title}</h1>
          {description ? <p className="text-sm text-foreground-muted">{description}</p> : null}
        </div>
        {children}
      </Card>
    </main>
  );
}
