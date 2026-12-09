"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { StatCard } from "@/components/ui/stat-card";
import { useToast } from "@/components/ui/toast";
import { Icon } from "@/design-system/icons";
import { ApiError, describeError } from "@/lib/api";
import type { Money } from "@/lib/api/schemas";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useAuditLog, useDailyClosingPreview, useVenueMutation } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";
import { useUrlState } from "@/lib/url-state";
import { parseMajorToMinorAllowZero, subtractMoney } from "../payments/lib";
import { redactText } from "../audit/redact";

function venueToday(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

const formSchema = z.object({
  counted: z.string().refine((v) => parseMajorToMinorAllowZero(v) !== null, "Enter the counted cash, for example 4200 or 4200.50"),
  reason: z.string().max(500, "Keep the reason under 500 characters"),
});
type FormValues = z.infer<typeof formSchema>;

export function DailyClosingScreen() {
  const venue = useVenue();
  const today = venueToday(venue.timezone);
  const [f, setF] = useUrlState({ date: "" });
  const date = f.date || today;
  const preview = useDailyClosingPreview(date);
  const [result, setResult] = useState<{ date: string; difference: Money; actual: Money } | null>(null);

  return (
    <ScreenFrame path="/daily-closing">
      <div className="flex flex-col gap-4">
        <div className="max-w-xs">
          <FormField label="Business date" help="Venue local date">
            <DatePicker value={date} onChange={(d) => setF({ date: d })} />
          </FormField>
        </div>
        {preview.isPending ? (
          <LoadingState label="Loading closing preview" />
        ) : preview.error ? (
          <ErrorState error={preview.error} onRetry={() => preview.refetch()} />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Expected cash" value={formatMoney(preview.data.expectedCash)} icon="payments" />
              <StatCard label="Online payments (UPI, Razorpay)" value={formatMoney(preview.data.onlineCaptured)} icon="payments" hint="Settled outside the till, not counted" />
              <StatCard label="Unresolved cases" value={preview.data.unresolvedCases} icon="attention" />
              <StatCard label="Live sessions" value={preview.data.liveSessions} icon="sessions" hint="Complete them before closing" />
            </div>
            {preview.data.unresolvedCases > 0 ? (
              <p role="status" className="flex items-start gap-2 rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">
                <Icon name="warning" />
                <span>
                  {preview.data.unresolvedCases} case(s) still need attention. Resolve them before closing if possible.{" "}
                  <Link href="/attention" className="underline underline-offset-4">Open Attention Needed</Link>
                </span>
              </p>
            ) : null}
            {preview.data.closed ? (
              <ClosedNotice date={date} result={result?.date === date ? result : null} />
            ) : (
              <CloseForm onClosed={setResult} date={date} expected={preview.data.expectedCash} version={preview.data.version} unresolved={preview.data.unresolvedCases} />
            )}
          </>
        )}
        <CorrectionAudit date={date} />
      </div>
    </ScreenFrame>
  );
}

function ClosedNotice({ date, result }: { date: string; result: { difference: Money; actual: Money } | null }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 pt-4" role="status">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success"><Icon name="success" className="h-3.5 w-3.5" /> Closed</Badge>
          <span className="text-sm">{date} is closed. Closing records are append-only and are not edited or deleted.</span>
        </div>
        {result ? (
          <p className="text-sm">Counted {formatMoney(result.actual)}. Difference from expected: <strong className="tabular-nums">{formatMoney(result.difference)}</strong></p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function CloseForm({ date, expected, version, unresolved, onClosed }: { date: string; expected: Money; version: number; unresolved: number; onClosed: (r: { date: string; difference: Money; actual: Money }) => void }) {
  const { can } = useSession();
  const { toast } = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: { counted: "", reason: "" } });
  const { errors } = form.formState;
  const counted = useWatch({ control: form.control, name: "counted" });

  const diff = useMemo<Money | null>(() => {
    const minor = parseMajorToMinorAllowZero(counted ?? "");
    return minor === null ? null : subtractMoney({ amountMinor: minor, currency: expected.currency }, expected);
  }, [counted, expected]);
  const differs = diff !== null && BigInt(diff.amountMinor) !== 0n;

  const submit = useVenueMutation({
    intent: `daily-closing.${date}`,
    mutationFn: (c, v: { actualCash: Money; reason?: string }) => c.api.dailyClosing.submit(c.venueId, date, v, { idempotencyKey: c.idempotencyKey, expectedVersion: version }),
    invalidate: (venueId) => [queryKeys.venue(venueId).dailyClosing(date), queryKeys.venue(venueId).audit()],
  });

  const onSubmit = form.handleSubmit(async (v) => {
    setFormError(null);
    if (differs && v.reason.trim().length < 3) {
      form.setError("reason", { message: "A reason is required when counted cash differs from expected" });
      return;
    }
    const actualCash = { amountMinor: parseMajorToMinorAllowZero(v.counted)!, currency: expected.currency };
    try {
      const r = await submit.mutateAsync({ actualCash, reason: v.reason.trim() || undefined });
      onClosed({ date, difference: r.difference, actual: r.actualCash });
      toast({ tone: "success", title: "Day closed", description: `${date} was closed.` });
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) {
        if (e.fieldErrors.actualCash) form.setError("counted", { message: e.fieldErrors.actualCash[0] });
        if (e.fieldErrors.reason) form.setError("reason", { message: e.fieldErrors.reason[0] });
      }
      setFormError(describeError(e).message);
    }
  });

  if (!can("finance.manage")) return <p className="text-sm text-foreground-muted">Closing the day needs the finance manager permission.</p>;

  return (
    <Card>
      <CardHeader><CardTitle>Close {date}</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate aria-label="Close the day" className="flex max-w-lg flex-col gap-3">
          {formError ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{formError}</p> : null}
          <FormField label="Counted cash" error={errors.counted?.message} help={`Expected ${formatMoney(expected)}`} required>
            <Input inputMode="decimal" autoComplete="off" {...form.register("counted")} />
          </FormField>
          {diff ? (
            <p role="status" className={`text-sm ${differs ? "text-tone-warning-fg" : "text-tone-success-fg"}`}>
              <Icon name={differs ? "warning" : "success"} />{" "}
              {differs ? `Difference ${formatMoney(diff)} (${BigInt(diff.amountMinor) > 0n ? "over" : "short"})` : "Counted cash matches expected"}
            </p>
          ) : null}
          <FormField label="Reason" error={errors.reason?.message} help={differs ? "Required because the counts differ." : unresolved > 0 ? "Optional. Mention why unresolved cases remain." : "Optional"} required={differs}>
            <Textarea rows={3} {...form.register("reason")} />
          </FormField>
          <Button icon="complete" type="submit" loading={submit.isPending}>Close day</Button>
        </form>
      </CardContent>
    </Card>
  );
}

function CorrectionAudit({ date }: { date: string }) {
  const { can } = useSession();
  if (!can("audit.view")) return null;
  return <CorrectionAuditInner date={date} />;
}

function CorrectionAuditInner({ date }: { date: string }) {
  const venue = useVenue();
  const q = useAuditLog({ entityType: "daily-closing" });
  const rows = (q.data?.items ?? []).filter((a) => a.entityId === date);
  return (
    <Card>
      <CardHeader><CardTitle>Closing and correction history for {date}</CardTitle></CardHeader>
      <CardContent>
        {q.isPending ? (
          <LoadingState label="Loading closing history" rows={2} />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-foreground-muted">No closing activity recorded for this date.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {rows.map((a) => (
              <li key={a.id}>
                <span className="font-medium">{a.action}</span> by {a.actor} at {formatInstant(a.at, venue.timezone)}
                {a.reason ? `: ${redactText(a.reason)}` : ""}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
