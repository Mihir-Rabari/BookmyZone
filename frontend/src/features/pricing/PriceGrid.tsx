"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useLookup } from "@/features/resource-kit/lookups";
import { setTargetPrice, targetIndex, type PricingDraft } from "./model";

type Edit = (fn: (d: PricingDraft) => PricingDraft) => void;
type Errors = Record<string, string>;

const HOUR = 60;
const HALF = 30;
const label = (n: number) => `${n} ${n === 1 ? "player" : "players"}`;

/**
 * The price grid, one station at a time, by number of players. Rows run from 1 player up to the most that station seats, so you
 * are never asked for a party size it cannot take. The 1 player row is the normal price; a row for more players replaces it for
 * that party size, and a blank one uses the 1 player price. A blank 30 minute box means 30 minute bookings are not available.
 */
export function PriceGrid({ draft, edit, errors }: { draft: PricingDraft; edit: Edit; errors?: Errors }) {
  const stations = useLookup("stations");
  const [pick, setPick] = useState("");
  const list = [...stations.items].sort((a, b) => Number(b.online) - Number(a.online));
  const station = list.find((s) => s.id === pick) ?? list[0];

  if (!station) {
    return (
      <Card>
        <CardHeader><CardTitle>Price grid</CardTitle></CardHeader>
        <CardContent><p className="text-sm text-foreground-muted">Add a station above, then set its prices here.</p></CardContent>
      </Card>
    );
  }
  const who = station.name;
  const rows = Array.from({ length: Math.max(1, station.capacity) }, (_, i) => i + 1);
  const capOf = new Map(stations.items.map((s) => [s.id, s.capacity]));
  const venueMax = Math.max(1, ...stations.items.filter((s) => s.online).map((s) => s.capacity));
  const players = (n: number) => (n <= 1 ? 0 : n);

  const read = (n: number, m: number) => draft.targets[targetIndex(draft.targets, "station", station.id, players(n), m)]?.price ?? "";
  const errorOf = (n: number, m: number) => errors?.[`targets.${targetIndex(draft.targets, "station", station.id, players(n), m)}.price`];
  const write = (n: number, m: number, price: string) =>
    edit((d) => ({ ...d, targets: setTargetPrice(d.targets, { kind: "station", targetId: station.id, mode: "base", players: players(n), minutes: m }, price) }));
  const placeholder = (n: number, m: number) => (n > 1 ? "Same as 1 player" : m === HOUR ? "Price" : "Not bookable");
  const clearRow = (n: number) =>
    edit((d) => ({ ...d, targets: d.targets.filter((t) => !(t.kind === "station" && t.targetId === station.id && t.players === String(n))) }));

  // Saved prices nobody can use: a 1 player price (the normal price is the 1 player price) or more players than the station seats.
  // The server refuses to publish a price above what a station seats, so offer a one click clean up instead of hiding them.
  const stale = draft.players.filter((r) => r.players === "1" || Number(r.players) > venueMax).length
    + draft.targets.filter((t) => t.kind === "station" && (t.players === "1" || Number(t.players) > (capOf.get(t.targetId) ?? venueMax))).length;
  const clearStale = () =>
    edit((d) => ({
      ...d,
      players: d.players.filter((r) => !(r.players === "1" || Number(r.players) > venueMax)),
      targets: d.targets.filter((t) => !(t.kind === "station" && (t.players === "1" || Number(t.players) > (capOf.get(t.targetId) ?? venueMax)))),
    }));

  return (
    <Card>
      <CardHeader><CardTitle>Price grid</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="max-w-xs">
          <FormField label="Station" help={`Up to ${label(station.capacity)}.`}>
            <Select
              aria-label="Prices for"
              options={list.map((s) => ({ value: s.id, label: s.name }))}
              value={station.id}
              onValueChange={setPick}
            />
          </FormField>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Prices for {who} by number of players</caption>
            <thead>
              <tr className="text-left text-foreground-muted">
                <th scope="col" className="p-1 font-medium">Players</th>
                <th scope="col" className="p-1 font-medium">1 hour</th>
                <th scope="col" className="p-1 font-medium">30 minutes</th>
                <th scope="col" className="p-1"><span className="sr-only">Clear</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((n) => {
                const e = errorOf(n, HOUR) ?? errorOf(n, HALF);
                return (
                  <tr key={n}>
                    <th scope="row" className="p-1 text-left font-medium">
                      {label(n)}
                      {n === 1 ? <span className="block text-xs font-normal text-foreground-muted">Normal price</span> : null}
                    </th>
                    <td className="p-1 align-top">
                      <Input aria-label={`${who} ${label(n)} hour price`} aria-invalid={errorOf(n, HOUR) ? true : undefined} inputMode="decimal" placeholder={placeholder(n, HOUR)} value={read(n, HOUR)} onChange={(ev) => write(n, HOUR, ev.target.value)} />
                    </td>
                    <td className="p-1 align-top">
                      <Input aria-label={`${who} ${label(n)} 30 minute price`} aria-invalid={errorOf(n, HALF) ? true : undefined} inputMode="decimal" placeholder={placeholder(n, HALF)} value={read(n, HALF)} onChange={(ev) => write(n, HALF, ev.target.value)} />
                      {e ? <p className="text-xs text-tone-danger-fg">{e}</p> : null}
                    </td>
                    <td className="p-1 align-top">
                      {n > 1 && (read(n, HOUR) || read(n, HALF)) ? (
                        <Button icon="delete" type="button" variant="ghost" size="sm" aria-label={`Clear ${who} ${label(n)} prices`} onClick={() => clearRow(n)}>Clear</Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {stale > 0 ? (
          <div role="status" data-testid="stale-player-prices" className="flex flex-wrap items-center gap-3 rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">
            <span>{stale} saved {stale === 1 ? "price" : "prices"} can never be used (more players than a station seats, or a separate 1 player price).</span>
            <Button icon="delete" type="button" variant="secondary" size="sm" onClick={clearStale}>Remove them</Button>
          </div>
        ) : null}
        <p className="text-xs text-foreground-muted">
          The 1 player row is the normal price. A row for more players replaces it for that party size. The price is the total for the booking, not per person.
        </p>
      </CardContent>
    </Card>
  );
}
