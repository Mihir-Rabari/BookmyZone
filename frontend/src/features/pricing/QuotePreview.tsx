"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { useLookup } from "@/features/resource-kit/lookups";
import { formatMoney } from "@/lib/formatting";
import { gameAcceptsAccessory } from "@/lib/compat";
import { estimateSelection, type PricingValues } from "./model";

const NONE = "__none";

/**
 * Quote preview for one concrete booking: a real station (never "any"), the players it seats, a game and accessories that fit
 * its type, and a duration. The type list only offers types that have a bookable station, the station list only that type's
 * stations, and games and accessories only those compatible with the type, so a game that does not run on a VR rig never appears
 * under it. Pricing follows the backend: an item priced "own" is the whole price, an add-on is added on top.
 */
export function QuotePreview({ values, currency, minuteChoices }: { values: PricingValues | null; currency: string; minuteChoices: number[] }) {
  const types = useLookup("station-types");
  const stations = useLookup("stations");
  const games = useLookup("games");
  const accessories = useLookup("accessories");

  const [stationPick, setStationPick] = useState("");
  const [players, setPlayers] = useState(1);
  const [minutes, setMinutes] = useState(60);
  const [gameId, setGameId] = useState(NONE);
  const [picked, setPicked] = useState<string[]>([]);

  const bookable = stations.items.filter((s) => s.online);
  const station = bookable.find((s) => s.id === stationPick) ?? bookable[0];
  const typeId = station?.stationTypeId;
  const typeOptions = types.items.filter((t) => bookable.some((s) => s.stationTypeId === t.id));
  const stationOptions = bookable.filter((s) => s.stationTypeId === typeId);

  const playerCount = Math.min(Math.max(1, players), station?.capacity ?? 1);

  const compatible = (list?: string[]) => !typeId || !list || list.includes(typeId);
  // Station type narrows both lists. A game only offers the accessories it works with, and an accessory already ticked only
  // leaves the games that work with it.
  const typeGames = games.items.filter((g) => compatible(g.compatibleStationTypeIds));
  const typeAccessories = accessories.items.filter((a) => compatible(a.compatibleStationTypeIds));
  const gameList = typeGames.filter((g) => picked.every((id) => gameAcceptsAccessory(g, id)));
  const game = gameList.find((g) => g.id === gameId);
  const accessoryList = typeAccessories.filter((a) => gameAcceptsAccessory(game, a.id));
  const accessoryPicks = accessoryList.filter((a) => picked.includes(a.id));

  const reset = () => { setGameId(NONE); setPicked([]); };
  const result = !values || !station
    ? null
    : estimateSelection(
        values,
        {
          stationId: station.id,
          players: playerCount,
          minutes,
          game: game ? { id: game.id, name: game.name, mode: game.pricingMode ?? "free" } : undefined,
          accessories: accessoryPicks.map((a) => ({ id: a.id, name: a.name, mode: a.pricingMode })),
        },
        station.name,
      );
  const money = (n: number) => formatMoney({ amountMinor: String(n), currency });

  if (!station) {
    return (
      <Card>
        <CardHeader><CardTitle>Quote preview</CardTitle></CardHeader>
        <CardContent><p className="text-sm text-foreground-muted">Add an online station to preview a quote.</p></CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader><CardTitle>Quote preview</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2">
          <FormField label="Station type">
            <Select
              aria-label="Quote station type"
              options={typeOptions.map((t) => ({ value: t.id, label: t.name }))}
              value={typeId}
              onValueChange={(v) => {
                setStationPick(bookable.find((s) => s.stationTypeId === v)?.id ?? "");
                reset();
              }}
            />
          </FormField>
          <FormField label="Station">
            <Select
              aria-label="Quote station"
              options={stationOptions.map((s) => ({ value: s.id, label: s.name }))}
              value={station.id}
              onValueChange={(v) => { setStationPick(v); reset(); }}
            />
          </FormField>
          <FormField label="Players" help={`Up to ${station.capacity}`}>
            <Select
              aria-label="Quote players"
              options={Array.from({ length: Math.min(station.capacity, 12) }, (_, i) => ({ value: String(i + 1), label: `${i + 1} ${i === 0 ? "player" : "players"}` }))}
              value={String(playerCount)}
              onValueChange={(v) => setPlayers(Number(v))}
            />
          </FormField>
          <FormField label="Duration">
            <Select
              aria-label="Quote duration"
              options={minuteChoices.map((m) => ({ value: String(m), label: m === 60 ? "1 hour" : `${m} minutes` }))}
              value={String(minutes)}
              onValueChange={(v) => setMinutes(Number(v))}
            />
          </FormField>
        </div>

        <FormField label="Game">
          <Select
            aria-label="Quote game"
            options={[{ value: NONE, label: gameList.length ? "No game" : "No compatible games" }, ...gameList.map((g) => ({ value: g.id, label: g.name }))]}
            value={game ? gameId : NONE}
            onValueChange={setGameId}
          />
        </FormField>

        {accessoryList.length > 0 ? (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm font-medium">Accessories</legend>
            {accessoryList.map((a) => (
              <label key={a.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={picked.includes(a.id)}
                  onCheckedChange={(c) => setPicked((p) => (c === true ? [...p, a.id] : p.filter((x) => x !== a.id)))}
                />
                {a.name}
              </label>
            ))}
          </fieldset>
        ) : null}

        {result?.ok ? (
          <dl data-testid="quote-preview" className="flex flex-col gap-1 text-sm">
            {result.estimate.lines.map((l) => (
              <div key={l.label} className="flex justify-between gap-2">
                <dt>{l.label}</dt>
                <dd>{money(l.amountMinor)}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-2 border-t pt-1 font-medium">
              <dt>Estimated total</dt>
              <dd>{money(result.estimate.totalMinor)}</dd>
            </div>
          </dl>
        ) : (
          <p data-testid="quote-preview-empty" className="text-sm text-foreground-muted">{result ? result.reason : "Fix the highlighted prices to see an estimate."}</p>
        )}
        <p className="text-xs text-foreground-muted">Estimated from the tariffs on this page. Real quotes come from the server and also apply memberships and rewards. Existing bookings keep their original quote.</p>
      </CardContent>
    </Card>
  );
}
