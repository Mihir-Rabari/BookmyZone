"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useLookup } from "@/features/resource-kit/lookups";
import { removeTargetPlayerCount, setTargetPrice, targetIndex, targetPlayerCounts, type TargetKind, type TargetRow } from "./model";

type Update = (fn: (rows: TargetRow[]) => TargetRow[]) => void;
type Errors = Record<string, string>;

const label = (n: number) => (n === 0 ? "Any players" : `${n} ${n === 1 ? "player" : "players"}`);

/**
 * Price per station and party size, like the owner's simulator: an hour price and a 30 minute price for each cell.
 * A blank 30 minute cell means a half hour cannot be booked on that station. A station without prices falls back to its station type tariff.
 */
export function StationPriceGrid({ rows, update, errors }: { rows: TargetRow[]; update: Update; errors?: Errors }) {
  const stations = useLookup("stations");
  const [extra, setExtra] = useState<number[]>([]);
  const counts = [...new Set([...targetPlayerCounts(rows), ...extra])].sort((a, b) => a - b);
  const cell = (id: string, n: number, m: number) => rows[targetIndex(rows, "station", id, n, m)]?.price ?? "";
  const err = (id: string, n: number, m: number) => errors?.[`targets.${targetIndex(rows, "station", id, n, m)}.price`];
  const set = (id: string, n: number, m: number, price: string) => update((r) => setTargetPrice(r, { kind: "station", targetId: id, mode: "base", players: n, minutes: m }, price));
  const items = stations.items;

  return (
    <Card>
      <CardHeader><CardTitle>Price per station</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-foreground-muted">Set a price for one hour and for 30 minutes for each station and party size. Leave a 30 minute box blank and that station cannot be booked for 30 minutes. A station with no price here uses the price of its station type.</p>
        {stations.loading ? <p className="text-sm text-foreground-muted">Loading stations</p> : null}
        {!stations.loading && items.length === 0 ? <p className="text-sm text-foreground-muted">Add stations first.</p> : null}
        {items.length > 0 && counts.length === 0 ? <p className="text-sm text-foreground-muted">Add a party size to start entering prices.</p> : null}
        {counts.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Station prices by party size</caption>
              <thead>
                <tr className="text-left">
                  <th scope="col" className="p-1">Station</th>
                  {counts.map((n) => (
                    <th key={n} scope="col" className="p-1">
                      {label(n)}
                      <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${label(n)} prices`} onClick={() => { setExtra((e) => e.filter((x) => x !== n)); update((r) => removeTargetPlayerCount(r, n)); }}>Remove</Button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <tr key={s.id}>
                    <th scope="row" className="p-1 text-left font-medium">{s.name}</th>
                    {counts.map((n) => (
                      <td key={n} className="p-1 align-top">
                        <div className="flex gap-1">
                          <Input aria-label={`${s.name} ${label(n)} hour price`} aria-invalid={err(s.id, n, 60) ? true : undefined} inputMode="decimal" placeholder="Hour" value={cell(s.id, n, 60)} onChange={(e) => set(s.id, n, 60, e.target.value)} />
                          <Input aria-label={`${s.name} ${label(n)} 30 minute price`} aria-invalid={err(s.id, n, 30) ? true : undefined} inputMode="decimal" placeholder="Not bookable" value={cell(s.id, n, 30)} onChange={(e) => set(s.id, n, 30, e.target.value)} />
                        </div>
                        {err(s.id, n, 60) ?? err(s.id, n, 30) ? <p className="text-xs text-tone-danger-fg">{err(s.id, n, 60) ?? err(s.id, n, 30)}</p> : null}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <div className="max-w-xs">
          <Select
            aria-label="Add a party size to the station grid"
            options={[0, ...Array.from({ length: 12 }, (_, i) => i + 1)].filter((n) => !counts.includes(n)).map((n) => ({ value: String(n), label: label(n) }))}
            value=""
            placeholder="Add a party size"
            onValueChange={(v) => setExtra((e) => [...e, Number(v)])}
          />
        </div>
      </CardContent>
    </Card>
  );
}

const MODE_TEXT = { addon: "Add-on, added to the station price", own: "Own price" } as const;

/** Price of each accessory and game that is priced as an add-on or at its own price. The mode itself is set on the accessory or game. */
export function ExtraPriceCards({ rows, update, errors }: { rows: TargetRow[]; update: Update; errors?: Errors }) {
  return (
    <>
      <ExtraCard title="Accessory prices" kind="accessory" rows={rows} update={update} errors={errors} />
      <ExtraCard title="Game prices" kind="game" rows={rows} update={update} errors={errors} />
    </>
  );
}

function ExtraCard({ title, kind, rows, update, errors }: { title: string; kind: Exclude<TargetKind, "station">; rows: TargetRow[]; update: Update; errors?: Errors }) {
  const accessories = useLookup("accessories");
  const games = useLookup("games");
  const items = (kind === "accessory" ? accessories.items : games.items).filter((x) => x.pricingMode === "addon" || x.pricingMode === "own");
  const cell = (id: string, mode: "addon" | "own", m: number) => rows[targetIndex(rows, kind, id, 0, m, mode)]?.price ?? "";
  const err = (id: string, mode: "addon" | "own", m: number) => errors?.[`targets.${targetIndex(rows, kind, id, 0, m, mode)}.price`];
  const set = (id: string, mode: "addon" | "own", m: number, price: string) => update((r) => setTargetPrice(r, { kind, targetId: id, mode, players: 0, minutes: m }, price));
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-foreground-muted">Price for one hour and for 30 minutes. A blank 30 minute price means it cannot be booked for 30 minutes.</p>
        {items.length === 0 ? <p className="text-sm text-foreground-muted">Nothing here is priced as an add-on or at its own price yet.</p> : null}
        {items.map((x) => {
          const mode = x.pricingMode as "addon" | "own";
          return (
            <div key={x.id} className="grid grid-cols-[1fr_1fr_1fr] items-start gap-2">
              <div>
                <p className="text-sm font-medium">{x.name}</p>
                <p className="text-xs text-foreground-muted">{MODE_TEXT[mode]}</p>
              </div>
              <div>
                <Input aria-label={`${x.name} hour price`} aria-invalid={err(x.id, mode, 60) ? true : undefined} inputMode="decimal" placeholder="Hour" value={cell(x.id, mode, 60)} onChange={(e) => set(x.id, mode, 60, e.target.value)} />
                {err(x.id, mode, 60) ? <p className="text-xs text-tone-danger-fg">{err(x.id, mode, 60)}</p> : null}
              </div>
              <div>
                <Input aria-label={`${x.name} 30 minute price`} aria-invalid={err(x.id, mode, 30) ? true : undefined} inputMode="decimal" placeholder="Not bookable" value={cell(x.id, mode, 30)} onChange={(e) => set(x.id, mode, 30, e.target.value)} />
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
