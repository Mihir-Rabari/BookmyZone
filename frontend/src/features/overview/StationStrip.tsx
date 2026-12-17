"use client";

import Link from "next/link";
import { Icon, stationTypeIcon } from "@/design-system/icons";
import { useFloorClock } from "@/features/live-floor/use-floor-clock";
import type { LiveFloor } from "@/lib/api/schemas";
import { cn } from "@/lib/utils";
import { chipState, type ChipKind } from "./overview-model";

/** Status colour language: live green glow, ending soon amber, overrun red, free neutral, booked blue, offline grey-blue. */
const CHIP: Record<ChipKind, string> = {
  live: "border-tone-accent-border bg-primary-subtle text-foreground shadow-[0_0_16px_-6px_var(--c-primary)]",
  ending: "border-tone-warning-border bg-tone-warning-bg text-tone-warning-fg",
  over: "border-tone-danger-border bg-tone-danger-bg text-tone-danger-fg",
  free: "border-border bg-surface text-foreground-muted",
  booked: "border-tone-info-border bg-tone-info-bg text-tone-info-fg",
  offline: "border-dashed border-tone-neutral-border bg-tone-neutral-bg text-tone-neutral-fg opacity-80",
};

/** One chip per station: type icon, name, status word and remaining time. Links to the Live Floor. */
export function StationStrip({ stations, at, receivedAtMs }: { stations: LiveFloor["stations"]; at: string; receivedAtMs: number }) {
  const nowMs = useFloorClock(at, receivedAtMs);
  if (stations.length === 0) return <p className="text-body text-foreground-muted">No stations are set up yet.</p>;
  return (
    <ul aria-label="Stations" className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {stations.map((s) => {
        const c = chipState(s, nowMs);
        return (
          <li key={s.stationId}>
            <Link
              href="/live-floor"
              aria-label={`${s.stationName}, ${c.label}${c.detail ? `, ${c.detail}` : ""}`}
              className={cn("flex items-center gap-3 rounded-xl border px-3 py-2.5 hover:-translate-y-px hover:shadow-[var(--p-shadow-md)] motion-reduce:hover:translate-y-0", CHIP[c.kind])}
            >
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface/60">
                <Icon name={stationTypeIcon(s.stationTypeName)} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body font-semibold text-foreground">{s.stationName}</span>
                <span className="truncate text-caption">{c.label}</span>
              </span>
              {c.detail ? <span className="text-body font-semibold tabular-nums">{c.detail}</span> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
