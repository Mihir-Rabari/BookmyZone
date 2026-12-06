"use client";

import { useMemo, useState } from "react";
import { useLookup } from "@/features/resource-kit/lookups";
import { MultiCheck } from "../memberships/MultiCheck";
import { describePlayers, type PoolScope } from "@/lib/loyalty-scope";
import type { PoolOverlap } from "@/lib/api/schemas";

/** Names of everything a loyalty can be scoped to, with a lookup that never fails on an id that was removed since. */
export function useScopeLookups() {
  const types = useLookup("station-types");
  const games = useLookup("games");
  const accessories = useLookup("accessories");
  return useMemo(() => {
    const names = (items: { id: string; name: string }[], unknown: string) => (ids: string[]) => ids.map((id) => items.find((i) => i.id === id)?.name ?? unknown);
    return {
      types: types.items,
      games: games.items,
      accessories: accessories.items,
      loading: types.loading || games.loading || accessories.loading,
      names: { types: names(types.items, "Removed station type"), games: names(games.items, "Removed game"), accessories: names(accessories.items, "Removed accessory") },
    };
  }, [types.items, games.items, accessories.items, types.loading, games.loading, accessories.loading]);
}

export type ScopeLookups = ReturnType<typeof useScopeLookups>;

/** How a list restricts one thing: nothing, only the picked ones, or everything but the picked ones. */
export type ListMode = "any" | "include" | "exclude";

export const modeOf = (include: string[], exclude: string[]): ListMode => (include.length ? "include" : exclude.length ? "exclude" : "any");

const MODES: { value: ListMode; label: (noun: string) => string }[] = [
  { value: "any", label: (n) => `Any ${n}` },
  { value: "include", label: () => "Only these" },
  { value: "exclude", label: () => "Everything except these" },
];

/**
 * One scope dimension (station types, games or accessories): a mode and the picked items. Switching the mode moves the picks between
 * the include list and the exclude list, so a list can never end up both included and excluded. The mode is kept here because
 * "Only these" with nothing ticked yet has to stay selected.
 */
export function ScopeList({
  legend,
  noun,
  options,
  include,
  exclude,
  onChange,
  emptyHint,
  anyHelp,
}: {
  legend: string;
  noun: string;
  options: { value: string; label: string }[];
  include: string[];
  exclude: string[];
  onChange: (next: { include: string[]; exclude: string[] }) => void;
  emptyHint: string;
  anyHelp: string;
}) {
  const [mode, setMode] = useState<ListMode>(modeOf(include, exclude));
  const picked = mode === "exclude" ? exclude : include;
  const emit = (m: ListMode, ids: string[]) => onChange(m === "include" ? { include: ids, exclude: [] } : m === "exclude" ? { include: [], exclude: ids } : { include: [], exclude: [] });
  return (
    <fieldset className="flex flex-col gap-2 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{legend}</legend>
      <div role="radiogroup" aria-label={`${legend} rule`} className="flex flex-wrap gap-1.5">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={mode === m.value}
            onClick={() => {
              setMode(m.value);
              emit(m.value, m.value === "any" ? [] : picked);
            }}
            className={`rounded-full border px-3 py-1 text-xs transition-colors ${mode === m.value ? "border-primary bg-primary/10 font-medium text-foreground" : "text-foreground-muted hover:bg-surface-hover"}`}
          >
            {m.label(noun)}
          </button>
        ))}
      </div>
      {mode === "any" ? (
        <p className="text-xs text-foreground-muted">{anyHelp}</p>
      ) : (
        <MultiCheck legend={mode === "include" ? `Only these ${noun}s count` : `These ${noun}s never count`} options={options} value={picked} onChange={(ids) => emit(mode, ids)} emptyHint={emptyHint} />
      )}
    </fieldset>
  );
}

export type PlayersMode = "any" | "single" | "multi" | "exact" | "range";

export const playersModeOf = (min: number, max: number | null): PlayersMode => {
  if (min <= 1 && max === null) return "any";
  if (min === 1 && max === 1) return "single";
  if (min === 2 && max === null) return "multi";
  if (max !== null && min === max) return "exact";
  return "range";
};

export const PLAYER_PRESETS: { value: PlayersMode; label: string; help: string }[] = [
  { value: "any", label: "Any number of players", help: "Solo and group sessions count together." },
  { value: "single", label: "Single player", help: "Only bookings for 1 player." },
  { value: "multi", label: "Multiplayer", help: "Bookings for 2 or more players." },
  { value: "exact", label: "Exact number", help: "Only bookings for exactly this many players." },
  { value: "range", label: "Range", help: "From a minimum to a maximum number of players." },
];

/** One line for a scope in the list: the station types, players and games, and accessories only when they restrict something. */
export function scopeChips(s: PoolScope, names: ScopeLookups["names"]): string[] {
  const part = (inc: string[], exc: string[], n: (ids: string[]) => string[], any: string) => (inc.length ? n(inc).join(", ") : exc.length ? `${any}, not ${n(exc).join(", ")}` : any);
  const chips = [part(s.includedStationTypeIds, s.excludedStationTypeIds, names.types, "Any station type"), describePlayers(s.minPlayers, s.maxPlayers), part(s.includedGameIds, s.excludedGameIds, names.games, "Any game")];
  if (s.includedAccessoryIds.length || s.excludedAccessoryIds.length) chips.push(part(s.includedAccessoryIds, s.excludedAccessoryIds, names.accessories, "Any accessory"));
  return chips;
}

/** Where two loyalties meet, in words: "PS5, 2 or more players, any game". */
export function overlapWhere(o: Pick<PoolOverlap, "sharedStationTypeIds" | "sharedPlayers" | "sharedGames">, names: ScopeLookups["names"], totalTypes: number): string {
  const where: string[] = [];
  where.push(o.sharedStationTypeIds.length >= totalTypes && totalTypes > 0 ? "any station type" : names.types(o.sharedStationTypeIds).join(", "));
  if (o.sharedPlayers) where.push(describePlayers(o.sharedPlayers.min, o.sharedPlayers.max).toLowerCase());
  where.push(o.sharedGames === "any" ? "any game" : names.games(o.sharedGames).join(", "));
  return where.join(", ");
}
