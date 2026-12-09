"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ErrorState } from "@/components/ui/states";
import { describeError } from "@/lib/api";
import type { MembershipPlan } from "@/lib/api/schemas";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import { useRuleOptions } from "./use-rule-options";

const ANY = "any";

/**
 * Eligibility preview. The server evaluates the plan for the entered booking context
 * and returns the explanation and per-rule denial reasons; nothing is computed here.
 */
export function PlanPreview({ plan }: { plan: MembershipPlan }) {
  const opts = useRuleOptions();
  const [stationTypeId, setStationTypeId] = useState(ANY);
  const [stationId, setStationId] = useState(ANY);
  const [gameId, setGameId] = useState(ANY);
  const [accessoryId, setAccessoryId] = useState(ANY);
  const [players, setPlayers] = useState("1");
  const [startLocal, setStartLocal] = useState("");
  const [duration, setDuration] = useState("60");
  const [playersError, setPlayersError] = useState<string | undefined>();
  const [errors, setErrors] = useState<{ station?: string; start?: string; duration?: string }>({});
  const api = useApi();

  const run = useVenueMutation({
    intent: `plan.preview.${plan.id}`,
    mutationFn: (c, ctx: Record<string, unknown>) => api.memberships.previewPlan(c.venueId, plan.id, ctx),
    invalidate: () => [],
  });

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d+$/.test(players) || Number(players) < 1) {
      setPlayersError("Enter the exact player count, 1 or more");
      return;
    }
    setPlayersError(undefined);
    // The server prices and evaluates a concrete booking, so a station, a start and a length are required.
    const next: typeof errors = {};
    if (stationId === ANY) next.station = "Choose a station";
    if (!startLocal) next.start = "Enter when the booking starts";
    if (!/^\d+$/.test(duration) || Number(duration) < 1) next.duration = "Enter whole minutes, 1 or more";
    setErrors(next);
    if (Object.keys(next).length) return;
    const ctx: Record<string, unknown> = { players: Number(players), durationMinutes: Number(duration) };
    if (stationTypeId !== ANY) ctx.stationTypeId = stationTypeId;
    if (stationId !== ANY) ctx.stationId = stationId;
    if (gameId !== ANY) ctx.gameId = gameId;
    if (accessoryId !== ANY) ctx.accessoryId = accessoryId;
    ctx.startAt = new Date(startLocal).toISOString();
    run.mutate(ctx);
  };

  const withAny = (label: string, list: { value: string; label: string }[]) => [{ value: ANY, label }, ...list];
  const ruleName = (id: string) => plan.rules.find((r, i) => (r.id ?? `rule-${i + 1}`) === id)?.name ?? id;

  return (
    <section aria-labelledby="preview-heading" className="flex flex-col gap-3 rounded-lg border p-4">
      <h3 id="preview-heading" className="text-base font-semibold">
        Eligibility preview
      </h3>
      <p className="text-sm text-foreground-muted">Describe a booking. The server explains whether this plan applies and why.</p>
      {opts.error ? <ErrorState error={opts.error} onRetry={() => void opts.refetch()} /> : null}
      <form onSubmit={onSubmit} noValidate className="grid gap-3 sm:grid-cols-2">
        <FormField label="Station type">
          <Select options={withAny("Any station type", opts.stationTypes)} value={stationTypeId} onValueChange={setStationTypeId} />
        </FormField>
        <FormField label="Station" error={errors.station} required>
          <Select options={withAny("Choose a station", opts.stations)} value={stationId} onValueChange={setStationId} />
        </FormField>
        <FormField label="Game">
          <Select options={withAny("Any game", opts.games)} value={gameId} onValueChange={setGameId} />
        </FormField>
        <FormField label="Accessory">
          <Select options={withAny("No accessory", opts.accessories)} value={accessoryId} onValueChange={setAccessoryId} />
        </FormField>
        <FormField label="Players" error={playersError} required>
          <Input inputMode="numeric" value={players} onChange={(e) => setPlayers(e.target.value)} />
        </FormField>
        <FormField label="Start" error={errors.start} help="Venue local time. Used for day and time windows." required>
          <Input type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} />
        </FormField>
        <FormField label="Duration (minutes)" error={errors.duration} required>
          <Input inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} />
        </FormField>
        <div className="sm:col-span-2">
          <Button icon="search" type="submit" loading={run.isPending}>
            Check eligibility
          </Button>
        </div>
      </form>
      {run.isError ? <p role="alert" className="text-sm text-tone-danger-fg">{describeError(run.error).message}</p> : null}
      {run.data ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-2 rounded-md border bg-surface-muted p-3 text-sm" data-testid="preview-result">
          <div className="flex items-center gap-2">
            <Badge tone={run.data.eligible ? "success" : "danger"}>{run.data.eligible ? "Eligible" : "Not eligible"}</Badge>
            <span>{run.data.explanation}</span>
          </div>
          {run.data.appliedRuleIds.length > 0 ? (
            <p>
              <span className="font-medium">Applied rules:</span> {run.data.appliedRuleIds.map(ruleName).join(", ")}
            </p>
          ) : null}
          {run.data.rejectedRules.length > 0 ? (
            <div>
              <p className="font-medium">Rules that did not apply</p>
              <ul className="list-disc pl-5">
                {run.data.rejectedRules.map((r) => (
                  <li key={r.ruleId}>
                    {ruleName(r.ruleId)}: {r.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
