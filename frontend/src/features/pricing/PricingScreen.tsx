"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ConfigPublishPanel } from "@/features/config-kit/ConfigPublishPanel";
import { ConfigScreenShell } from "@/features/config-kit/ConfigScreenShell";
import { Icon } from "@/design-system/icons";
import { useSession } from "@/lib/auth/session";
import { useConfig } from "@/lib/query/hooks";
import { AccessoriesScreen } from "@/features/accessories/AccessoriesScreen";
import { GamesScreen } from "@/features/games/GamesScreen";
import { BundlesScreen } from "@/features/bundles/BundlesScreen";
import { LoyaltyPoolsScreen } from "@/features/loyalty/LoyaltyPoolsScreen";
import { LoyaltyScreen } from "@/features/loyalty/LoyaltyScreen";
import { StationsScreen } from "@/features/stations/StationsScreen";
import Link from "next/link";
import type { ReactNode } from "react";
import type { ConfigDoc } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";
import { PriceGrid } from "./PriceGrid";
import { ExtraPriceCards } from "./TargetPrices";
import { draftFromValues, estimateQuote, validatePricing, type PricingDraft } from "./model";

export function PricingScreen() {
  return (
    <ConfigScreenShell path="/pricing" kind="pricing">
      {(doc, reload) => <PricingEditor key={doc.version} doc={doc} reload={reload} />}
    </ConfigScreenShell>
  );
}

function PricingEditor({ doc, reload }: { doc: ConfigDoc; reload: () => Promise<unknown> }) {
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
  const estimate = !values || !(minutes >= 1) || !(players >= 1) ? null : estimateQuote(values, players, minutes);
  const merged = values ? { ...doc.values, ...values } : null;

  const setDur = (i: number, patch: Partial<PricingDraft["durations"][number]>) => {
    setTouched(true);
    setDraft((d) => ({ ...d, durations: d.durations.map((r, k) => (k === i ? { ...r, ...patch } : r)) }));
  };
  const setPl = (i: number, patch: Partial<PricingDraft["players"][number]>) => {
    setTouched(true);
    setDraft((d) => ({ ...d, players: d.players.map((r, k) => (k === i ? { ...r, ...patch } : r)) }));
  };

  const editDraft = (fn: (d: PricingDraft) => PricingDraft) => { setTouched(true); setDraft(fn); };
  const isGridMinutes = (m: string) => m === "30" || m === "60";
  const otherPlayers = draft.players.map((r, i) => ({ r, i })).filter(({ r }) => !isGridMinutes(r.minutes));
  const otherDurations = draft.durations.map((r, i) => ({ r, i })).filter(({ r }) => r.minutes !== "30");

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <SectionNav />
        <Section id="time-billing" title="Time & billing" description="Prices are set per station, accessory and game below. Slot step and booking limits are venue policies that are published separately.">
        <BookingRulesSummary />
        <Card>
          <CardHeader><CardTitle>Currency</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <FormField label="Currency" error={show("currency")} required>
              <Input value={draft.currency} maxLength={3} onChange={(e) => { setTouched(true); setDraft((d) => ({ ...d, currency: e.target.value.toUpperCase() })); }} />
            </FormField>
          </CardContent>
        </Card>
        </Section>

        <EmbeddedSections />

        <Section id="prices" title="Prices" description="Pick Default to price every station at once, or pick a station to give it its own prices. Accessory and game prices follow.">
          <PriceGrid draft={draft} edit={editDraft} errors={touched ? errors : undefined} />
          <ExtraPriceCards rows={draft.targets} update={(fn) => editDraft((d) => ({ ...d, targets: fn(d.targets) }))} errors={touched ? errors : undefined} />
          <details className="text-sm">
            <summary className="cursor-pointer text-foreground-muted">Advanced: other durations and party sizes</summary>
            <div className="mt-3 flex flex-col gap-4">
              <Card>
                <CardHeader><CardTitle>Other durations</CardTitle></CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <p className="text-sm text-foreground-muted">Total price for a booking of exactly this length, for any party size. A longer duration cannot cost less than a shorter one.</p>
                  {otherDurations.length === 0 ? <p className="text-sm text-foreground-muted">No other durations are priced. Only durations with a price can be booked.</p> : null}
                  {otherDurations.map(({ r, i }) => (
                    <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
                      <FormField label={`Duration ${i + 1} (minutes)`} error={show(`durations.${i}.minutes`)}>
                        <Input inputMode="numeric" value={r.minutes} onChange={(e) => setDur(i, { minutes: e.target.value })} />
                      </FormField>
                      <FormField label={`Total price ${i + 1}`} error={show(`durations.${i}.price`)}>
                        <Input inputMode="decimal" value={r.price} onChange={(e) => setDur(i, { price: e.target.value })} />
                      </FormField>
                      <Button type="button" variant="ghost" size="sm" className="mt-6" aria-label={`Remove duration tariff ${i + 1}`} onClick={() => editDraft((d) => ({ ...d, durations: d.durations.filter((_, k) => k !== i) }))}>Remove</Button>
                    </div>
                  ))}
                  <Button type="button" variant="secondary" size="sm" className="self-start" onClick={() => editDraft((d) => ({ ...d, durations: [...d.durations, { minutes: "", price: "" }] }))}>
                    <Icon name="add" /> Add duration tariff
                  </Button>
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle>Other player prices</CardTitle></CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <p className="text-sm text-foreground-muted">Total price for a booking of this length when exactly this many people play. More players cannot cost less for the same duration.</p>
                  {otherPlayers.length === 0 ? <p className="text-sm text-foreground-muted">No other player prices. The grid above covers 30 and 60 minutes.</p> : null}
                  {otherPlayers.map(({ r, i }, pos) => (
                    <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-start gap-2">
                      <FormField label={`Players ${pos + 1}`} error={show(`players.${i}.players`)}>
                        <Input inputMode="numeric" value={r.players} onChange={(e) => setPl(i, { players: e.target.value })} />
                      </FormField>
                      <FormField label={`Player price duration ${pos + 1} (minutes)`} error={show(`players.${i}.minutes`)}>
                        <Input inputMode="numeric" value={r.minutes} onChange={(e) => setPl(i, { minutes: e.target.value })} />
                      </FormField>
                      <FormField label={`Player price total ${pos + 1}`} error={show(`players.${i}.price`)}>
                        <Input inputMode="decimal" value={r.price} onChange={(e) => setPl(i, { price: e.target.value })} />
                      </FormField>
                      <Button type="button" variant="ghost" size="sm" className="mt-6" aria-label={`Remove player price ${pos + 1}`} onClick={() => editDraft((d) => ({ ...d, players: d.players.filter((_, k) => k !== i) }))}>Remove</Button>
                    </div>
                  ))}
                  <Button type="button" variant="secondary" size="sm" className="self-start" onClick={() => editDraft((d) => ({ ...d, players: [...d.players, { players: "", minutes: "", price: "" }] }))}>
                    <Icon name="add" /> Add player price
                  </Button>
                </CardContent>
              </Card>
            </div>
          </details>
        </Section>

        <LoyaltyAndPlansSections />
      </div>

      <div className="flex flex-col gap-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start lg:overflow-y-auto">
        <p className="text-xs text-foreground-muted">Publishing here applies to the duration tariffs and player prices. Stations, accessories, games and loyalty programs save as soon as you save them.</p>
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
                <div className="flex justify-between gap-2 border-t pt-1 font-medium">
                  <dt>Estimated total</dt>
                  <dd>{formatMoney({ amountMinor: String(estimate.totalMinor), currency: draft.currency })}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-foreground-muted">Enter players and minutes that have a price to see an estimate.</p>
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

const SECTIONS = [
  ["time-billing", "Time & billing"],
  ["stations", "Stations"],
  ["accessories", "Accessories"],
  ["games", "Games"],
  ["bundles", "Bundles"],
  ["prices", "Prices"],
  ["loyalty", "Loyalty"],
  ["plans", "Plans"],
] as const;

function SectionNav() {
  return (
    <nav aria-label="Pricing sections" className="sticky top-0 z-10 flex flex-wrap gap-2 border-b bg-background py-2">
      {SECTIONS.map(([id, label]) => (
        <a key={id} href={`#${id}`} className="rounded-md px-2 py-1 text-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground">{label}</a>
      ))}
    </nav>
  );
}

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="flex scroll-mt-14 flex-col gap-3">
      <div>
        <h2 id={`${id}-heading`} className="text-lg font-medium">{title}</h2>
        {description ? <p className="text-sm text-foreground-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** Read-only view of the booking rules policy (slot step, durations) with a link to edit it where it is published. */
function BookingRulesSummary() {
  const q = useConfig("policies");
  const grid = (q.data?.values as { gridMinutes?: unknown } | undefined)?.gridMinutes;
  const slot = typeof grid === "number" ? `${grid} minutes` : "the venue default";
  const maxAcc = (q.data?.values as { maxAccessoriesPerBooking?: unknown } | undefined)?.maxAccessoriesPerBooking;
  return (
    <Card>
      <CardHeader><CardTitle>Slot step and booking limits</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        <p>Slot step: {q.isPending ? "loading" : slot}. Prices below apply to durations that are a multiple of the slot step.</p>
        <p>Max accessories per booking: {q.isPending ? "loading" : typeof maxAcc === "number" ? maxAcc : "the venue default (1)"}.</p>
        <p className="text-foreground-muted">Slot step, lead time and allowed durations are booking rules. Opening windows are working hours. Both are published with their own history.</p>
        <p className="flex gap-4">
          <Link className="underline" href="/settings">Edit booking rules and max accessories in Settings</Link>
          <Link className="underline" href="/working-hours">Edit opening hours</Link>
        </p>
      </CardContent>
    </Card>
  );
}

/** Sections whose relations are edited through the existing resource screens, embedded on this page. */
function EmbeddedSections() {
  const { can } = useSession();
  const resources = can("resources.manage");
  const note = <p className="text-sm text-foreground-muted">You need the resources permission to edit this section.</p>;
  return (
    <>
      <Section id="stations" title="1. Stations" description="Pick each station's type from the dropdown. The type decides which accessories and games can be used there.">
        {resources ? <StationsScreen embedded /> : note}
      </Section>
      <Section id="accessories" title="2. Accessories" description="Choose how each accessory is priced (included free, add-on on top of the rate, or its own price) and which station types it is compatible with.">
        {resources ? <AccessoriesScreen embedded /> : note}
      </Section>
      <Section id="games" title="Games" description="Choose the station types each game runs on.">
        {resources ? <GamesScreen embedded /> : note}
      </Section>
      <Section id="bundles" title="3. Bundles" description="Book several stations together at one price. Pick the stations from the list, then set the players and prices. The wizard lists each bundle next to the stations.">
        {resources ? <BundlesScreen embedded /> : note}
      </Section>
    </>
  );
}

export function LoyaltyAndPlansSections() {
  const { can } = useSession();
  return (
    <>
      <Section id="loyalty" title="Loyalty rules" description="Loyalty pools: paid hours needed, reward hours, rewards per month and the station types and accessories that do not count. Assign a pool to each game in the Games section.">
        {can("resources.manage") ? <LoyaltyPoolsScreen embedded /> : <p className="text-sm text-foreground-muted">You need the resources permission to edit this section.</p>}
        {can("resources.manage") ? <details className="text-sm"><summary className="cursor-pointer text-foreground-muted">Older loyalty programs</summary><LoyaltyScreen embedded /></details> : null}
      </Section>
      <Section id="plans" title="Plans">
        <Card>
          <CardContent className="flex flex-col gap-2 pt-4 text-sm">
            <p className="text-foreground-muted">Membership plans, their included time and the stations and games they cover are built in the plan builder.</p>
            <Link className="underline" href="/memberships">Open membership plans</Link>
          </CardContent>
        </Card>
      </Section>
    </>
  );
}
