"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ConfigPublishPanel } from "@/features/config-kit/ConfigPublishPanel";
import { ConfigScreenShell } from "@/features/config-kit/ConfigScreenShell";
import { Icon } from "@/design-system/icons";
import type { ConfigDoc } from "@/lib/api/schemas";
import { DAYS, draftFromValues, isOvernight, validateHours, type Day, type HoursDraft, type WindowDraft } from "./model";

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function WorkingHoursScreen() {
  return (
    <ConfigScreenShell path="/working-hours" kind="schedule">
      {(doc, reload) => <HoursEditor key={doc.version} doc={doc} reload={reload} />}
    </ConfigScreenShell>
  );
}

function HoursEditor({ doc, reload }: { doc: ConfigDoc; reload: () => Promise<unknown> }) {
  const initial = useMemo(() => draftFromValues(doc.values), [doc]);
  const [draft, setDraft] = useState<HoursDraft>(initial);
  const [touched, setTouched] = useState(false);
  const { errors, values } = useMemo(() => validateHours(draft), [draft]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const show = (k: string) => (touched ? errors[k] : undefined);
  const edit = (fn: (d: HoursDraft) => HoursDraft) => {
    setTouched(true);
    setDraft(fn);
  };
  const setDay = (day: Day, patch: Partial<HoursDraft["days"][Day]>) => edit((d) => ({ ...d, days: { ...d.days, [day]: { ...d.days[day], ...patch } } }));
  const setWindow = (day: Day, i: number, patch: Partial<WindowDraft>) => setDay(day, { windows: draft.days[day].windows.map((w, k) => (k === i ? { ...w, ...patch } : w)) });
  const merged = values ? { ...doc.values, ...values } : null;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader><CardTitle>Weekly hours</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-foreground-muted">Times are in the venue time zone. A day can have several opening windows, for example a morning and an evening shift. A closing time earlier than the opening time means the window runs past midnight. Windows must not overlap.</p>
            {DAYS.map((day) => {
              const v = draft.days[day];
              return (
                <fieldset key={day} className="flex flex-col gap-2 rounded-md border p-3">
                  <legend className="sr-only">{cap(day)}</legend>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="w-24 text-sm font-medium" aria-hidden="true">{cap(day)}</span>
                    <div className="flex items-center gap-2">
                      <Checkbox id={`closed-${day}`} checked={v.closed} onCheckedChange={(c) => setDay(day, { closed: c === true })} />
                      <Label htmlFor={`closed-${day}`}>{cap(day)} closed</Label>
                    </div>
                  </div>
                  {show(`${day}.windows`) ? <p role="alert" className="text-sm text-tone-danger-fg">{show(`${day}.windows`)}</p> : null}
                  {v.closed ? null : v.windows.map((w, i) => (
                    <div key={i} className="grid items-start gap-3 sm:grid-cols-[1fr_1fr_auto]">
                      <FormField label={`${cap(day)} window ${i + 1} opens`} error={show(`${day}.${i}.open`)}>
                        <Input type="time" value={w.open} onChange={(e) => setWindow(day, i, { open: e.target.value })} />
                      </FormField>
                      <FormField label={`${cap(day)} window ${i + 1} closes`} error={show(`${day}.${i}.close`)}>
                        <Input type="time" value={w.close} onChange={(e) => setWindow(day, i, { close: e.target.value })} />
                      </FormField>
                      <div className="flex flex-col gap-2 pt-6">
                        <Button icon="delete" type="button" variant="ghost" size="sm" aria-label={`Remove ${day} window ${i + 1}`} onClick={() => setDay(day, { windows: v.windows.filter((_, k) => k !== i) })}>Remove</Button>
                        {isOvernight(w) ? <Badge tone="info"><Icon name="moon" className="h-3.5 w-3.5" />Closes next day</Badge> : null}
                      </div>
                    </div>
                  ))}
                  {v.closed ? null : (
                    <Button icon="add" type="button" variant="secondary" size="sm" className="self-start" onClick={() => setDay(day, { windows: [...v.windows, { open: "", close: "" }] })}>
                      Add {day} window
                    </Button>
                  )}
                </fieldset>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Holidays</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            {draft.holidays.length === 0 ? <p className="text-sm text-foreground-muted">No holidays. The venue follows the weekly hours every day.</p> : null}
            {draft.holidays.map((h, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
                <FormField label={`Holiday ${i + 1} date`} error={show(`holidays.${i}.date`)}>
                  <Input type="date" value={h.date} onChange={(e) => edit((d) => ({ ...d, holidays: d.holidays.map((x, k) => (k === i ? { ...x, date: e.target.value } : x)) }))} />
                </FormField>
                <FormField label={`Holiday ${i + 1} name`} error={show(`holidays.${i}.name`)}>
                  <Input value={h.name} onChange={(e) => edit((d) => ({ ...d, holidays: d.holidays.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) }))} />
                </FormField>
                <Button icon="delete" type="button" variant="ghost" size="sm" className="mt-6" aria-label={`Remove holiday ${i + 1}`} onClick={() => edit((d) => ({ ...d, holidays: d.holidays.filter((_, k) => k !== i) }))}>Remove</Button>
              </div>
            ))}
            <Button icon="add" type="button" variant="secondary" size="sm" className="self-start" onClick={() => edit((d) => ({ ...d, holidays: [...d.holidays, { date: "", name: "" }] }))}>
              Add holiday
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Special closures</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            {draft.closures.length === 0 ? <p className="text-sm text-foreground-muted">No special closures.</p> : null}
            {draft.closures.map((c, i) => (
              <div key={i} className="grid items-start gap-2 sm:grid-cols-[1fr_1fr_1.5fr_auto]">
                <FormField label={`Closure ${i + 1} from`} error={show(`closures.${i}.from`)}>
                  <Input type="date" value={c.from} onChange={(e) => edit((d) => ({ ...d, closures: d.closures.map((x, k) => (k === i ? { ...x, from: e.target.value } : x)) }))} />
                </FormField>
                <FormField label={`Closure ${i + 1} to`} error={show(`closures.${i}.to`)}>
                  <Input type="date" value={c.to} onChange={(e) => edit((d) => ({ ...d, closures: d.closures.map((x, k) => (k === i ? { ...x, to: e.target.value } : x)) }))} />
                </FormField>
                <FormField label={`Closure ${i + 1} reason`} error={show(`closures.${i}.reason`)}>
                  <Input value={c.reason} onChange={(e) => edit((d) => ({ ...d, closures: d.closures.map((x, k) => (k === i ? { ...x, reason: e.target.value } : x)) }))} />
                </FormField>
                <Button icon="delete" type="button" variant="ghost" size="sm" className="mt-6" aria-label={`Remove closure ${i + 1}`} onClick={() => edit((d) => ({ ...d, closures: d.closures.filter((_, k) => k !== i) }))}>Remove</Button>
              </div>
            ))}
            <Button icon="add" type="button" variant="secondary" size="sm" className="self-start" onClick={() => edit((d) => ({ ...d, closures: [...d.closures, { from: "", to: "", reason: "" }] }))}>
              Add closure
            </Button>
          </CardContent>
        </Card>
      </div>

      <ConfigPublishPanel
        kind="schedule"
        doc={doc}
        draft={merged}
        dirty={dirty}
        invalidReason={Object.keys(errors).length ? "Fix the highlighted fields before publishing." : undefined}
        onReload={() => void reload()}
        onUseAsDraft={(v) => { setTouched(true); setDraft(draftFromValues(v)); }}
      />
    </div>
  );
}
