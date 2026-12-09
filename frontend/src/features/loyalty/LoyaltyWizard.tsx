"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Icon } from "@/design-system/icons";
import { describeError } from "@/lib/api";
import type { LoyaltyPool } from "@/lib/api/schemas";
import { emptyScope, type PoolScope } from "@/lib/loyalty-scope";
import { useApi, useResourceMutations } from "@/lib/query/hooks";
import { useVenueId } from "@/lib/auth/session";
import { overlapWhere, PLAYER_PRESETS, playersModeOf, ScopeList, scopeChips, useScopeLookups, type PlayersMode } from "./scope-ui";

const STEPS = ["Rule", "What counts", "Priority and overlaps"] as const;

interface Draft {
  name: string;
  thresholdHours: string;
  rewardHours: string;
  repeatsPerMonth: string;
  expiryDays: string;
  scope: PoolScope;
  playersMode: PlayersMode;
  exact: string;
  min: string;
  max: string;
  priority: string;
}

export const emptyDraft = (): Draft => ({
  name: "", thresholdHours: "10", rewardHours: "1", repeatsPerMonth: "", expiryDays: "90", scope: emptyScope(), playersMode: "any", exact: "2", min: "2", max: "", priority: "100",
});

export function draftOf(p: LoyaltyPool): Draft {
  const mode = playersModeOf(p.minPlayers, p.maxPlayers);
  return {
    name: p.name, thresholdHours: String(p.thresholdHours), rewardHours: String(p.rewardHours), repeatsPerMonth: p.repeatsPerMonth === null ? "" : String(p.repeatsPerMonth), expiryDays: String(p.expiryDays),
    scope: {
      includedStationTypeIds: p.includedStationTypeIds, excludedStationTypeIds: p.excludedStationTypeIds, includedGameIds: p.includedGameIds, excludedGameIds: p.excludedGameIds,
      includedAccessoryIds: p.includedAccessoryIds, excludedAccessoryIds: p.excludedAccessoryIds, minPlayers: p.minPlayers, maxPlayers: p.maxPlayers,
    },
    playersMode: mode, exact: String(p.minPlayers), min: String(p.minPlayers), max: p.maxPlayers === null ? "" : String(p.maxPlayers), priority: String(p.priority),
  };
}

const wholeMinutes = (hours: number) => Number.isFinite(hours) && hours > 0 && Math.abs(hours * 60 - Math.round(hours * 60)) < 1e-9;

/** Players the draft covers, from the chosen preset. */
function playersOf(d: Draft): { min: number; max: number | null; error?: string } {
  switch (d.playersMode) {
    case "single": return { min: 1, max: 1 };
    case "multi": return { min: 2, max: null };
    case "exact": {
      const n = Number(d.exact);
      return Number.isInteger(n) && n >= 1 ? { min: n, max: n } : { min: 1, max: null, error: "Enter a whole number of players, at least 1" };
    }
    case "range": {
      const lo = Number(d.min);
      const hi = d.max.trim() === "" ? null : Number(d.max);
      if (!Number.isInteger(lo) || lo < 1) return { min: 1, max: null, error: "The minimum is a whole number, at least 1" };
      if (hi !== null && (!Number.isInteger(hi) || hi < lo)) return { min: lo, max: null, error: "The maximum must be a whole number, not below the minimum. Leave it blank for no limit" };
      return { min: lo, max: hi };
    }
    default: return { min: 1, max: null };
  }
}

function ruleErrors(d: Draft): Partial<Record<"name" | "thresholdHours" | "rewardHours" | "repeatsPerMonth" | "expiryDays", string>> {
  const e: Partial<Record<"name" | "thresholdHours" | "rewardHours" | "repeatsPerMonth" | "expiryDays", string>> = {};
  if (!d.name.trim()) e.name = "Give the loyalty a name";
  if (!wholeMinutes(Number(d.thresholdHours))) e.thresholdHours = "Enter hours above 0, in whole minutes (for example 10 or 0.5)";
  if (!wholeMinutes(Number(d.rewardHours))) e.rewardHours = "Enter hours above 0, in whole minutes (for example 1 or 0.5)";
  if (d.repeatsPerMonth.trim() !== "" && !(Number.isInteger(Number(d.repeatsPerMonth)) && Number(d.repeatsPerMonth) >= 1)) e.repeatsPerMonth = "Leave blank for no limit, or a whole number from 1";
  if (!(Number.isInteger(Number(d.expiryDays)) && Number(d.expiryDays) >= 1)) e.expiryDays = "Enter whole days, at least 1";
  return e;
}

const priorityError = (d: Draft) => (Number.isInteger(Number(d.priority)) && Number(d.priority) >= 1 && Number(d.priority) <= 1000 ? undefined : "Enter a whole number from 1 to 1000");

/** The body a save (or a preview) sends. Everything the wizard collects, so an edit always overwrites a whole scope. */
export function payloadOf(d: Draft): Record<string, unknown> {
  const players = playersOf(d);
  return {
    name: d.name.trim(), thresholdHours: Number(d.thresholdHours), rewardHours: Number(d.rewardHours), repeatsPerMonth: d.repeatsPerMonth.trim() === "" ? null : Number(d.repeatsPerMonth), expiryDays: Number(d.expiryDays),
    includedStationTypeIds: d.scope.includedStationTypeIds, excludedStationTypeIds: d.scope.excludedStationTypeIds, includedGameIds: d.scope.includedGameIds, excludedGameIds: d.scope.excludedGameIds,
    includedAccessoryIds: d.scope.includedAccessoryIds, excludedAccessoryIds: d.scope.excludedAccessoryIds, minPlayers: players.min, maxPlayers: players.max, priority: Number(d.priority),
  };
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function LoyaltyWizard({ open, pool, onOpenChange, onSaved }: { open: boolean; pool?: LoyaltyPool; onOpenChange: (o: boolean) => void; onSaved: (p: LoyaltyPool) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={pool ? "Edit loyalty" : "New loyalty"} description="Customers earn free hours from the paid hours that match what this loyalty covers." className="max-w-2xl">
        {open ? <WizardBody key={pool?.id ?? "new"} pool={pool} onSaved={onSaved} onCancel={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function WizardBody({ pool, onSaved, onCancel }: { pool?: LoyaltyPool; onSaved: (p: LoyaltyPool) => void; onCancel: () => void }) {
  const lookups = useScopeLookups();
  const mutations = useResourceMutations("loyalty-pools");
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => (pool ? draftOf(pool) : emptyDraft()));
  const [shown, setShown] = useState<Set<number>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const patchScope = (p: Partial<PoolScope>) => setDraft((d) => ({ ...d, scope: { ...d.scope, ...p } }));

  const rule = ruleErrors(draft);
  const players = playersOf(draft);
  const stepError = (s: number): boolean => (s === 0 ? Object.keys(rule).length > 0 : s === 1 ? Boolean(players.error) : Boolean(priorityError(draft)));
  const next = () => {
    if (stepError(step)) {
      setShown((s) => new Set(s).add(step));
      return;
    }
    setStep(step + 1);
  };
  const showing = (s: number) => shown.has(s);

  const api = useApi();
  const venueId = useVenueId();
  const body = payloadOf(draft);
  const debounced = useDebounced(JSON.stringify({ ...body, id: pool?.id }), 300);
  const preview = useQuery({
    queryKey: ["loyalty-preview", venueId, debounced],
    queryFn: ({ signal }) => api.loyaltyPools.preview(venueId, JSON.parse(debounced) as Record<string, unknown> & { id?: string }, { signal }),
    enabled: step === 2 && !stepError(0) && !stepError(1) && !priorityError(draft),
    placeholderData: (prev) => prev,
    retry: false,
  });
  const tie = preview.data?.blocking === true;

  const save = async () => {
    setFormError(null);
    if (stepError(0) || stepError(1) || priorityError(draft)) {
      setShown(new Set([0, 1, 2]));
      return;
    }
    try {
      const saved = pool
        ? await mutations.update.mutateAsync({ id: pool.id, patch: body, expectedVersion: pool.version })
        : await mutations.create.mutateAsync({ ...body, active: true });
      onSaved(saved);
    } catch (e) {
      setFormError(describeError(e).message);
    }
  };
  const saving = mutations.create.isPending || mutations.update.isPending;

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-wrap gap-2 text-xs" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined}>
            <button
              type="button"
              disabled={i > step && stepError(step)}
              onClick={() => (i <= step || !stepError(step)) && setStep(i)}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1 transition-colors ${i === step ? "border-primary bg-primary/10 font-medium" : i < step ? "text-foreground" : "text-foreground-muted"}`}
            >
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-surface-hover text-[10px]">{i < step ? <Icon name="check" /> : i + 1}</span>
              {label}
            </button>
          </li>
        ))}
      </ol>

      {formError ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p> : null}

      {step === 0 ? (
        <section className="flex flex-col gap-3" aria-label="Rule">
          <FormField label="Name" error={showing(0) ? rule.name : undefined} required help="For example: PS5 single player, or PS5 any players.">
            <Input value={draft.name} onChange={(e) => patch({ name: e.target.value })} autoFocus />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Paid hours needed" error={showing(0) ? rule.thresholdHours : undefined} required help="Paid hours that earn one reward. Included and redeemed time never counts.">
              <Input inputMode="decimal" value={draft.thresholdHours} onChange={(e) => patch({ thresholdHours: e.target.value })} />
            </FormField>
            <FormField label="Reward hours" error={showing(0) ? rule.rewardHours : undefined} required>
              <Input inputMode="decimal" value={draft.rewardHours} onChange={(e) => patch({ rewardHours: e.target.value })} />
            </FormField>
            <FormField label="Rewards per month" error={showing(0) ? rule.repeatsPerMonth : undefined} help="Blank means no monthly limit. Progress restarts each calendar month.">
              <Input inputMode="numeric" value={draft.repeatsPerMonth} onChange={(e) => patch({ repeatsPerMonth: e.target.value })} />
            </FormField>
            <FormField label="Reward expiry (days)" error={showing(0) ? rule.expiryDays : undefined} required>
              <Input inputMode="numeric" value={draft.expiryDays} onChange={(e) => patch({ expiryDays: e.target.value })} />
            </FormField>
          </div>
        </section>
      ) : null}

      {step === 1 ? (
        <section className="flex flex-col gap-3" aria-label="What counts">
          <p className="text-xs text-foreground-muted">Only paid hours that match everything below count towards this loyalty, and its free hours can be used only on bookings that match it too.</p>
          <ScopeList
            legend="Station types"
            noun="station type"
            options={lookups.types.map((t) => ({ value: t.id, label: t.name }))}
            include={draft.scope.includedStationTypeIds}
            exclude={draft.scope.excludedStationTypeIds}
            onChange={(n) => patchScope({ includedStationTypeIds: n.include, excludedStationTypeIds: n.exclude })}
            emptyHint={lookups.loading ? "Loading station types" : "No station types yet."}
            anyHelp="Every station type counts."
          />
          <fieldset className="flex flex-col gap-2 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">Players</legend>
            <div role="radiogroup" aria-label="Players rule" className="flex flex-wrap gap-1.5">
              {PLAYER_PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  role="radio"
                  aria-checked={draft.playersMode === p.value}
                  onClick={() => patch({ playersMode: p.value })}
                  className={`rounded-full border px-3 py-1 text-xs transition-colors ${draft.playersMode === p.value ? "border-primary bg-primary/10 font-medium text-foreground" : "text-foreground-muted hover:bg-surface-hover"}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-foreground-muted">{PLAYER_PRESETS.find((p) => p.value === draft.playersMode)?.help}</p>
            {draft.playersMode === "exact" ? (
              <div className="max-w-40"><FormField label="Players" error={showing(1) ? players.error : undefined}><Input inputMode="numeric" value={draft.exact} onChange={(e) => patch({ exact: e.target.value })} /></FormField></div>
            ) : null}
            {draft.playersMode === "range" ? (
              <div className="grid max-w-md gap-3 sm:grid-cols-2">
                <FormField label="Minimum players" error={showing(1) ? players.error : undefined}><Input inputMode="numeric" value={draft.min} onChange={(e) => patch({ min: e.target.value })} /></FormField>
                <FormField label="Maximum players" help="Blank means no upper limit."><Input inputMode="numeric" value={draft.max} onChange={(e) => patch({ max: e.target.value })} /></FormField>
              </div>
            ) : null}
          </fieldset>
          <ScopeList
            legend="Games"
            noun="game"
            options={lookups.games.map((g) => ({ value: g.id, label: g.name }))}
            include={draft.scope.includedGameIds}
            exclude={draft.scope.excludedGameIds}
            onChange={(n) => patchScope({ includedGameIds: n.include, excludedGameIds: n.exclude })}
            emptyHint={lookups.loading ? "Loading games" : "No games yet."}
            anyHelp="Any game counts, and so does a booking without a game."
          />
          <ScopeList
            legend="Accessories"
            noun="accessory"
            options={lookups.accessories.map((a) => ({ value: a.id, label: a.name }))}
            include={draft.scope.includedAccessoryIds}
            exclude={draft.scope.excludedAccessoryIds}
            onChange={(n) => patchScope({ includedAccessoryIds: n.include, excludedAccessoryIds: n.exclude })}
            emptyHint={lookups.loading ? "Loading accessories" : "No accessories yet."}
            anyHelp="Bookings count with or without accessories. Pick “Only these” to count only bookings that use one of them."
          />
        </section>
      ) : null}

      {step === 2 ? (
        <section className="flex flex-col gap-3" aria-label="Priority and overlaps">
          <FormField label="Priority" error={showing(2) ? priorityError(draft) : undefined} required help="When a booking matches more than one loyalty, only the one with the highest priority earns. A higher number wins.">
            <Input inputMode="numeric" value={draft.priority} onChange={(e) => patch({ priority: e.target.value })} />
          </FormField>

          <div className="rounded-md border p-3 text-sm" aria-label="Summary">
            <p className="font-medium">{draft.name.trim() || "Unnamed loyalty"}</p>
            <p className="text-foreground-muted">Pay {draft.thresholdHours} h, get {draft.rewardHours} h free{draft.repeatsPerMonth.trim() ? `, up to ${draft.repeatsPerMonth} per month` : ""}. Free hours last {draft.expiryDays} days.</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {scopeChips({ ...draft.scope, minPlayers: players.min, maxPlayers: players.max }, lookups.names).map((c) => <li key={c}><Badge tone="neutral">{c}</Badge></li>)}
            </ul>
          </div>

          <div aria-live="polite" className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Overlap check</h3>
            {preview.isPending && !preview.data ? <p className="text-sm text-foreground-muted">Checking other loyalties…</p> : null}
            {preview.isError ? <p role="alert" className="text-sm text-tone-danger-fg">{describeError(preview.error).message}</p> : null}
            {preview.data && preview.data.overlaps.length === 0 ? (
              <p className="flex items-center gap-1.5 text-sm text-tone-success-fg" data-testid="no-overlap"><Icon name="check" /> No other loyalty can match the same booking.</p>
            ) : null}
            {preview.data?.overlaps.map((o) => (
              <div
                key={o.poolId}
                role={o.resolution === "tie" ? "alert" : "status"}
                data-testid={`overlap-${o.resolution}`}
                className={`flex gap-2 rounded-md border p-3 text-sm ${o.resolution === "tie" ? "border-tone-danger-border bg-tone-danger-bg text-tone-danger-fg" : "border-tone-warning-border bg-tone-warning-bg text-tone-warning-fg"}`}
              >
                <Icon name="warning" />
                <div>
                  <p className="font-medium">Overlaps {o.name} (priority {o.priority})</p>
                  <p>Both match: {overlapWhere(o, lookups.names, lookups.types.length)}.</p>
                  <p>
                    {o.resolution === "wins" ? `On those bookings this loyalty earns and ${o.name} does not.` : null}
                    {o.resolution === "loses" ? `On those bookings ${o.name} earns and this loyalty does not.` : null}
                    {o.resolution === "tie" ? "Both have the same priority, so it is unclear which would earn. Give one a higher priority or narrow what it covers before saving." : null}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <Button icon={step === 0 ? "close" : "chevronLeft"} variant="ghost" onClick={step === 0 ? onCancel : () => setStep(step - 1)}>{step === 0 ? "Cancel" : "Back"}</Button>
        {step < STEPS.length - 1 ? (
          <Button icon="chevronRight" onClick={next}>Next</Button>
        ) : (
          <Button icon="save" onClick={() => void save()} loading={saving} disabled={tie}>{pool ? "Save changes" : "Create loyalty"}</Button>
        )}
      </div>
    </div>
  );
}
