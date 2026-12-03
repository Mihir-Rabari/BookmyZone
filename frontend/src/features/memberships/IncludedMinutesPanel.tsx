import { StatCard } from "@/components/ui/stat-card";
import { formatDuration } from "@/lib/formatting";
import { INCLUDED_LIFECYCLE, includedRemaining, type IncludedFigures } from "./included-minutes";

/** Included minutes of a membership with the reserve, consume, release and forfeit lifecycle. */
export function IncludedMinutesPanel(props: IncludedFigures) {
  const hasReserved = props.reservedMinutes !== undefined;
  return (
    <section aria-labelledby="included-heading" className="flex flex-col gap-3">
      <h3 id="included-heading" className="text-base font-semibold">
        Included minutes
      </h3>
      <div className={hasReserved ? "grid gap-3 sm:grid-cols-4" : "grid gap-3 sm:grid-cols-3"}>
        <StatCard label="Included" value={formatDuration(props.includedMinutes)} icon="clock" />
        {hasReserved ? <StatCard label="Reserved" value={formatDuration(props.reservedMinutes ?? 0)} icon="bookings" /> : null}
        <StatCard label="Consumed or forfeited" value={formatDuration(props.redeemedMinutes)} icon="sessions" />
        <StatCard label="Remaining" value={formatDuration(includedRemaining(props))} icon="memberships" />
      </div>
      <ul className="grid gap-1 text-xs text-foreground-muted sm:grid-cols-2" aria-label="How included minutes are used">
        {INCLUDED_LIFECYCLE.map((l) => (
          <li key={l.state}>
            <strong className="text-foreground">{l.state}:</strong> {l.rule}
          </li>
        ))}
      </ul>
    </section>
  );
}
