"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ConfigPublishPanel } from "@/features/config-kit/ConfigPublishPanel";
import { ConfigScreenShell } from "@/features/config-kit/ConfigScreenShell";
import { Icon } from "@/design-system/icons";
import type { ConfigDoc } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";
import { draftFromValues, estimateConfigured, estimateQuote, validatePricing, type PricingDraft } from "./model";

export function PricingScreen() {
  return (
    <ConfigScreenShell path="/pricing" kind="pricing">
      {(doc, reload) => <PricingEditor key={doc.version} doc={doc} reload={reload} />}
    </ConfigScreenShell>
  );
}

function PricingEditor({ doc, reload }: { doc: ConfigDoc; reload: () => Promise<unknown> }) {
  const noSurcharges = doc.unsupported?.includes("playerSurcharges") ?? false;
  const initial = useMemo(() => draftFromValues(doc.values), [doc]);
  const [draft, setDraft] = useState<PricingDraft>(initial);
  const [qPlayers, setQPlayers] = useState("2");
  const [qMinutes, setQMinutes] = useState("60");
  const { errors, values } = useMemo(() => validatePricing(draft), [draft]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const [touched, setTouched] = useState(false);
  const show = (k: string) => (touched ? errors[k] : undefined);

  const players = /^\d+$/.test(qPlayers) ? Number(qPlayers) : NaN;
  const minutes = /^\d+$/.test(qMinutes) ? Number(qMinutes) : NaN;
  const estimate = !values || !(minutes >= 1) ? null : noSurcharges ? estimateConfigured(values, minutes) : players >= 1 ? estimateQuote(values, players, minutes) : null;
  const merged = values ? { ...doc.values, ...values } : null;

  const setDur = (i: number, patch: Partial<PricingDraft["durations"][number]>) => {
    setTouched(true);
    setDraft((d) => ({ ...d, durations: d.durations.map((r, k) => (k === i ? { ...r, ...patch } : r)) }));
  };
  const setPl = (i: number, patch: Partial<PricingDraft["players"][number]>) => {
    setTouched(true);
    setDraft((d) => ({ ...d, players: d.players.map((r, k) => (k === i ? { ...r, ...patch } : r)) }));
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader><CardTitle>Base rate</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <FormField label={`Hourly rate (${draft.currency})`} error={show("rate")} required help={noSurcharges ? "The price of a 60 minute booking." : "Used for any duration without its own tariff."}>
              <Input inputMode="decimal" value={draft.rate} onChange={(e) => { setTouched(true); setDraft((d) => ({ ...d, rate: e.target.value })); }} />
            </FormField>
            <FormField label="Currency" error={show("currency")} required>
              <Input value={draft.currency} maxLength={3} onChange={(e) => { setTouched(true); setDraft((d) => ({ ...d, currency: e.target.value.toUpperCase() })); }} />
            </FormField>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Duration tariffs</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-foreground-muted">Total price for a booking of exactly this length. A longer duration cannot cost less than a shorter one.</p>
            {draft.durations.length === 0 ? <p className="text-sm text-foreground-muted">{noSurcharges ? "No other durations are priced. Only durations with a price can be booked." : "No duration tariffs. The hourly rate applies to every duration."}</p> : null}
            {draft.durations.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
                <FormField label={`Duration ${i + 1} (minutes)`} error={show(`durations.${i}.minutes`)}>
                  <Input inputMode="numeric" value={r.minutes} onChange={(e) => setDur(i, { minutes: e.target.value })} />
                </FormField>
                <FormField label={`Total price ${i + 1}`} error={show(`durations.${i}.price`)}>
                  <Input inputMode="decimal" value={r.price} onChange={(e) => setDur(i, { price: e.target.value })} />
                </FormField>
                <Button type="button" variant="ghost" size="sm" className="mt-6" aria-label={`Remove duration tariff ${i + 1}`} onClick={() => setDraft((d) => ({ ...d, durations: d.durations.filter((_, k) => k !== i) }))}>Remove</Button>
              </div>
            ))}
            <Button type="button" variant="secondary" size="sm" className="self-start" onClick={() => { setTouched(true); setDraft((d) => ({ ...d, durations: [...d.durations, { minutes: "", price: "" }] })); }}>
              <Icon name="add" /> Add duration tariff
            </Button>
          </CardContent>
        </Card>

        {noSurcharges ? null : <Card>
          <CardHeader><CardTitle>Player surcharges</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-foreground-muted">Extra per hour from this many players. More players cannot reduce the surcharge.</p>
            {draft.players.length === 0 ? <p className="text-sm text-foreground-muted">No player surcharges.</p> : null}
            {draft.players.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
                <FormField label={`Players ${i + 1} (from)`} error={show(`players.${i}.players`)}>
                  <Input inputMode="numeric" value={r.players} onChange={(e) => setPl(i, { players: e.target.value })} />
                </FormField>
                <FormField label={`Extra per hour ${i + 1}`} error={show(`players.${i}.extra`)}>
                  <Input inputMode="decimal" value={r.extra} onChange={(e) => setPl(i, { extra: e.target.value })} />
                </FormField>
                <Button type="button" variant="ghost" size="sm" className="mt-6" aria-label={`Remove player surcharge ${i + 1}`} onClick={() => setDraft((d) => ({ ...d, players: d.players.filter((_, k) => k !== i) }))}>Remove</Button>
              </div>
            ))}
            <Button type="button" variant="secondary" size="sm" className="self-start" onClick={() => { setTouched(true); setDraft((d) => ({ ...d, players: [...d.players, { players: "", extra: "" }] })); }}>
              <Icon name="add" /> Add player surcharge
            </Button>
          </CardContent>
        </Card>}
      </div>

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader><CardTitle>Quote preview</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              <FormField label="Players"><Input inputMode="numeric" value={qPlayers} onChange={(e) => setQPlayers(e.target.value)} /></FormField>
              <FormField label="Minutes"><Input inputMode="numeric" value={qMinutes} onChange={(e) => setQMinutes(e.target.value)} /></FormField>
            </div>
            {estimate ? (
              <dl data-testid="quote-preview" className="flex flex-col gap-1 text-sm">
                {estimate.lines.map((l) => (
                  <div key={l.label} className="flex justify-between gap-2">
                    <dt>{l.label}</dt>
                    <dd>{formatMoney({ amountMinor: String(l.amountMinor), currency: draft.currency })}</dd>
                  </div>
                ))}
                <div className="flex justify-between gap-2 border-t pt-1 font-semibold">
                  <dt>Estimated total</dt>
                  <dd>{formatMoney({ amountMinor: String(estimate.totalMinor), currency: draft.currency })}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-foreground-muted">Fix the errors above and enter players and minutes to see an estimate.</p>
            )}
            <p className="text-xs text-foreground-muted">Estimated from the tariffs on this page. Real quotes come from the server and also apply memberships and rewards. Existing bookings keep their original quote.</p>
          </CardContent>
        </Card>
        <ConfigPublishPanel
          kind="pricing"
          doc={doc}
          draft={merged}
          dirty={dirty}
          invalidReason={Object.keys(errors).length ? "Fix the highlighted fields before publishing." : undefined}
          onReload={() => void reload()}
          onUseAsDraft={(v) => { setTouched(true); setDraft(draftFromValues(v)); }}
        />
      </div>
    </div>
  );
}
