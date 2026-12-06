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

const DEFAULT = "default";
const HOUR = 60;
const HALF = 30;
const label = (n: number) => (n === 0 ? "Any players" : `${n} ${n === 1 ? "player" : "players"}`);

/** Price of "any party size" for the default tariff: the 60 minute price is the hourly rate, the 30 minute price a duration tariff. */
function defaultCell(d: PricingDraft, n: number, m: number): { value: string; error: string | null } {
  if (n === 0) {
    if (m === HOUR) return { value: d.rate, error: "rate" };
    const i = d.durations.findIndex((r) => r.minutes === String(m));
    return { value: d.durations[i]?.price ?? "", error: i < 0 ? null : `durations.${i}.price` };
  }
  const i = d.players.findIndex((r) => r.players === String(n) && r.minutes === String(m));
  return { value: d.players[i]?.price ?? "", error: i < 0 ? null : `players.${i}.price` };
}

function setDefaultCell(d: PricingDraft, n: number, m: number, price: string): PricingDraft {
  const blank = price.trim() === "";
  if (n === 0) {
    if (m === HOUR) return { ...d, rate: price };
    const i = d.durations.findIndex((r) => r.minutes === String(m));
    if (blank) return i < 0 ? d : { ...d, durations: d.durations.filter((_, k) => k !== i) };
    if (i < 0) return { ...d, durations: [...d.durations, { minutes: String(m), price }] };
    return { ...d, durations: d.durations.map((r, k) => (k === i ? { ...r, price } : r)) };
  }
  const i = d.players.findIndex((r) => r.players === String(n) && r.minutes === String(m));
  if (blank) return i < 0 ? d : { ...d, players: d.players.filter((_, k) => k !== i) };
  if (i < 0) return { ...d, players: [...d.players, { players: String(n), minutes: String(m), price }] };
  return { ...d, players: d.players.map((r, k) => (k === i ? { ...r, price } : r)) };
}

/**
 * One price grid for the whole venue. Pick "Default" to price every station at once, or pick a station to give it its own
 * prices. Rows are party sizes, columns are one hour and 30 minutes. A blank box on a station uses the default price; a blank
 * 30 minute box with no default means 30 minute bookings are not available.
 */
export function PriceGrid({ draft, edit, errors }: { draft: PricingDraft; edit: Edit; errors?: Errors }) {
  const stations = useLookup("stations");
  const [view, setView] = useState(DEFAULT);
  const [extra, setExtra] = useState<number[]>([]);
  const station = stations.items.find((s) => s.id === view);
  const isDefault = !station;

  const counts = [
    ...new Set([
      0,
      ...extra,
      ...draft.players.filter((r) => r.minutes === String(HOUR) || r.minutes === String(HALF)).map((r) => Number(r.players)),
      ...draft.targets.filter((t) => t.kind === "station").map((t) => Number(t.players)),
    ]),
  ].filter((n) => n >= 0).sort((a, b) => a - b);

  const read = (n: number, m: number) => (station ? draft.targets[targetIndex(draft.targets, "station", station.id, n, m)]?.price ?? "" : defaultCell(draft, n, m).value);
  const errorOf = (n: number, m: number) => {
    if (!errors) return undefined;
    if (station) return errors[`targets.${targetIndex(draft.targets, "station", station.id, n, m)}.price`];
    const key = defaultCell(draft, n, m).error;
    return key ? errors[key] : undefined;
  };
  const write = (n: number, m: number, price: string) =>
    edit((d) => (station
      ? { ...d, targets: setTargetPrice(d.targets, { kind: "station", targetId: station.id, mode: "base", players: n, minutes: m }, price) }
      : setDefaultCell(d, n, m, price)));
  const placeholder = (n: number, m: number) => {
    if (isDefault) return m === HOUR ? "Price" : "Not bookable";
    const inherited = defaultCell(draft, n, m).value;
    return inherited ? `Default ${inherited}` : m === HOUR ? "Default" : "Not bookable";
  };
  const removeRow = (n: number) => {
    setExtra((e) => e.filter((x) => x !== n));
    edit((d) => {
      if (station) return { ...d, targets: d.targets.filter((t) => !(t.kind === "station" && t.targetId === station.id && t.players === String(n))) };
      return setDefaultCell(setDefaultCell(d, n, HOUR, ""), n, HALF, "");
    });
  };
  const who = station ? station.name : "Default";

  return (
    <Card>
      <CardHeader><CardTitle>Price grid</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="max-w-xs">
          <FormField label="Prices for" help={isDefault ? "Applies to every station that has no prices of its own." : `Only ${station.name}. Blank boxes use the default price.`}>
            <Select
              aria-label="Prices for"
              options={[{ value: DEFAULT, label: "Default (all stations)" }, ...stations.items.map((s) => ({ value: s.id, label: s.name }))]}
              value={view}
              onValueChange={setView}
            />
          </FormField>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Prices for {who} by party size</caption>
            <thead>
              <tr className="text-left text-foreground-muted">
                <th scope="col" className="p-1 font-medium">Players</th>
                <th scope="col" className="p-1 font-medium">1 hour</th>
                <th scope="col" className="p-1 font-medium">30 minutes</th>
                <th scope="col" className="p-1"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {counts.map((n) => {
                const e = errorOf(n, HOUR) ?? errorOf(n, HALF);
                return (
                  <tr key={n}>
                    <th scope="row" className="p-1 text-left font-medium">{label(n)}</th>
                    <td className="p-1 align-top">
                      <Input aria-label={`${who} ${label(n)} hour price`} aria-invalid={errorOf(n, HOUR) ? true : undefined} inputMode="decimal" placeholder={placeholder(n, HOUR)} value={read(n, HOUR)} onChange={(ev) => write(n, HOUR, ev.target.value)} />
                    </td>
                    <td className="p-1 align-top">
                      <Input aria-label={`${who} ${label(n)} 30 minute price`} aria-invalid={errorOf(n, HALF) ? true : undefined} inputMode="decimal" placeholder={placeholder(n, HALF)} value={read(n, HALF)} onChange={(ev) => write(n, HALF, ev.target.value)} />
                      {e ? <p className="text-xs text-tone-danger-fg">{e}</p> : null}
                    </td>
                    <td className="p-1 align-top">
                      {n === 0 && isDefault ? null : (
                        <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${who} ${label(n)} prices`} onClick={() => removeRow(n)}>Remove</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="max-w-xs">
          <Select
            aria-label="Add a party size"
            options={Array.from({ length: 12 }, (_, i) => i + 1).filter((n) => !counts.includes(n)).map((n) => ({ value: String(n), label: label(n) }))}
            value=""
            placeholder="Add a party size"
            onValueChange={(v) => setExtra((x) => [...x, Number(v)])}
          />
        </div>
        <p className="text-xs text-foreground-muted">
          &quot;Any players&quot; is the price when no party size has its own row. The price is the total for the booking, not per person.
        </p>
      </CardContent>
    </Card>
  );
}
