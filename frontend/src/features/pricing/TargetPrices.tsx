"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLookup } from "@/features/resource-kit/lookups";
import { setTargetPrice, targetIndex, type TargetKind, type TargetRow } from "./model";

type Update = (fn: (rows: TargetRow[]) => TargetRow[]) => void;
type Errors = Record<string, string>;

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
