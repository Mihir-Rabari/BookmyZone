"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { MfaEnrollment } from "@/features/auth/mfa-enrollment";
import { InvoiceSettingsPanel } from "@/features/documents/InvoiceSettingsPanel";
import { ConfigPublishPanel } from "@/features/config-kit/ConfigPublishPanel";
import { ConfigScreenShell } from "@/features/config-kit/ConfigScreenShell";
import { ThemeToggle } from "@/design-system/theme/theme-toggle";
import type { ConfigDoc } from "@/lib/api/schemas";
import { useVenue, useVenueId } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import { useApi } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";
import { AdminPasswordResetPanel } from "./AdminPasswordResetPanel";
import { draftFromValues, validatePolicies, type PolicyDraft } from "./model";

export function SettingsScreen() {
  // Held here, above PolicyEditor, because a partial publish bumps doc.version and remounts the editor.
  const [partialNotice, setPartialNotice] = useState<string | null>(null);
  return (
    <ConfigScreenShell path="/settings" kind="policies">
      {(doc, reload) => (
        <div className="flex flex-col gap-4">
          <PolicyEditor key={doc.version} doc={doc} reload={reload} partialNotice={partialNotice} onPartialPublish={setPartialNotice} />
          <Card>
            <CardHeader><CardTitle>Invoices</CardTitle></CardHeader>
            <CardContent><InvoiceSettingsPanel /></CardContent>
          </Card>
          <AdminPasswordResetPanel />
          <div className="grid gap-4 lg:grid-cols-2">
            <AppearanceAndSecurity />
            <SystemStatus />
          </div>
        </div>
      )}
    </ConfigScreenShell>
  );
}

function PolicyEditor({ doc, reload, partialNotice, onPartialPublish }: { doc: ConfigDoc; reload: () => Promise<unknown>; partialNotice: string | null; onPartialPublish: (m: string | null) => void }) {
  const initial = useMemo(() => draftFromValues(doc.values), [doc]);
  const [draft, setDraft] = useState<PolicyDraft>(initial);
  const [touched, setTouched] = useState(false);
  const { errors, values } = useMemo(() => validatePolicies(draft), [draft]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const set = <K extends keyof PolicyDraft>(k: K, v: PolicyDraft[K]) => {
    setTouched(true);
    setDraft((d) => ({ ...d, [k]: v }));
  };
  const show = (k: string) => (touched ? errors[k] : undefined);
  const merged = values ? { ...doc.values, ...values } : null;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader><CardTitle>Check-in and holds</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <FormField label="Show-up grace (minutes)" error={show("showUpGraceMinutes")} required help="Default 10. Zero allows check-in at the start time only.">
              <Input inputMode="numeric" value={draft.showUpGraceMinutes} onChange={(e) => set("showUpGraceMinutes", e.target.value)} />
            </FormField>
            <FormField label="Shifts allowed per booking" error={show("shiftAllowance")} required help="Shared by customer and admin shifts. The backend allows 0 or 1.">
              <Input inputMode="numeric" value={draft.shiftAllowance} onChange={(e) => set("shiftAllowance", e.target.value)} />
            </FormField>
            <FormField label="Payment hold (minutes)" error={show("holdMinutes")} required help="A hold ends at the earlier of this time after creation and the booking start.">
              <Input inputMode="numeric" value={draft.holdMinutes} onChange={(e) => set("holdMinutes", e.target.value)} />
            </FormField>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Backups</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {doc.unsupported?.includes("backupRetentionDays") ? (
              <p className="text-sm text-foreground-muted sm:col-span-2" data-testid="backup-retention-server">
                Backups are kept for 30 days by default. The retention is a server setting (BACKUP_RETENTION_DAYS) and cannot be changed from this screen yet.
              </p>
            ) : (
              <FormField label="Backup retention (days)" error={show("backupRetentionDays")} required help="Default 30. How long backups are kept before they are deleted.">
                <Input inputMode="numeric" value={draft.backupRetentionDays} onChange={(e) => set("backupRetentionDays", e.target.value)} />
              </FormField>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Booking grid</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <FormField label="Grid (minutes)" error={show("gridMinutes")} help="Leave empty while this is not decided. It is not defaulted.">
              <Input inputMode="numeric" value={draft.gridMinutes} onChange={(e) => set("gridMinutes", e.target.value)} />
            </FormField>
            <FormField label="Booking horizon (days)" error={show("bookingHorizonDays")} help="How far ahead bookings are allowed. Empty means not configured.">
              <Input inputMode="numeric" value={draft.bookingHorizonDays} onChange={(e) => set("bookingHorizonDays", e.target.value)} />
            </FormField>
            <FormField label="Shortest duration (minutes)" error={show("minDuration")} help="Empty means no minimum.">
              <Input inputMode="numeric" value={draft.minDuration} onChange={(e) => set("minDuration", e.target.value)} />
            </FormField>
            <FormField label="Longest duration (minutes)" error={show("maxDuration")} help="Empty means no maximum.">
              <Input inputMode="numeric" value={draft.maxDuration} onChange={(e) => set("maxDuration", e.target.value)} />
            </FormField>
            <FormField label="Max accessories per booking" error={show("maxAccessoriesPerBooking")} help="How many accessories one booking can carry. 0 turns accessories off for bookings.">
              <Input inputMode="numeric" value={draft.maxAccessoriesPerBooking} onChange={(e) => set("maxAccessoriesPerBooking", e.target.value)} />
            </FormField>
            <div className="sm:col-span-2 flex items-start gap-2">
              <Checkbox id="require-game" checked={draft.requireGame} onCheckedChange={(v) => set("requireGame", v === true)} />
              <div>
                <Label htmlFor="require-game">A game is required to book</Label>
                <p className="text-sm text-muted-foreground">On: every new booking, in the customer app and at the desk, must name a game. Bookings already made without one stay valid.</p>
              </div>
            </div>
            <div className="sm:col-span-2">
              <FormField label="Allowed durations (minutes)" error={show("allowedDurations")} help="Comma separated, for example 30, 60, 90, 120. Every duration needs a price, and a publish is rejected if one has none. Empty allows any multiple of the grid.">
                <Input value={draft.allowedDurations} onChange={(e) => set("allowedDurations", e.target.value)} />
              </FormField>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Cancellation fee</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <FormField label="Fee type" help="A policy uses either a fixed amount or a percentage, never both.">
              <Select
                options={[{ value: "percent", label: "Percentage of captured amount" }, { value: "fixed", label: "Fixed amount" }]}
                value={draft.feeMode}
                onValueChange={(v) => set("feeMode", v as PolicyDraft["feeMode"])}
              />
            </FormField>
            {draft.feeMode === "percent" ? (
              <FormField label="Fee percentage" error={show("feePercent")} required>
                <Input inputMode="numeric" value={draft.feePercent} onChange={(e) => set("feePercent", e.target.value)} />
              </FormField>
            ) : (
              <FormField label="Fixed fee amount" error={show("feeFixed")} required>
                <Input inputMode="decimal" value={draft.feeFixed} onChange={(e) => set("feeFixed", e.target.value)} />
              </FormField>
            )}
            <FormField label="Cancellation deadline (minutes before start)" error={show("cancellationDeadlineMinutes")} help="A cancellation made later than this is charged the fee. Zero means no fee applies until the start time." required>
              <Input inputMode="numeric" value={draft.cancellationDeadlineMinutes} onChange={(e) => set("cancellationDeadlineMinutes", e.target.value)} />
            </FormField>
            <FormField label="Fee basis" help="Fixed by policy: the fee is taken from the amount captured, so a partly paid booking is never charged more than was paid.">
              <Select options={[{ value: "captured_amount", label: "Captured amount" }]} value="captured_amount" disabled />
            </FormField>
            <p className="text-xs text-foreground-muted sm:col-span-2">The default fee is zero: nothing is charged until you set a percentage or a fixed amount.</p>
          </CardContent>
        </Card>
      </div>
      <ConfigPublishPanel
        kind="policies"
        doc={doc}
        draft={merged}
        dirty={dirty}
        invalidReason={Object.keys(errors).length ? "Fix the highlighted fields before publishing." : undefined}
        onReload={() => void reload()}
        onUseAsDraft={(v) => { setTouched(true); setDraft(draftFromValues(v)); }}
        partialNotice={partialNotice}
        onPartialPublish={onPartialPublish}
      />
    </div>
  );
}

function AppearanceAndSecurity() {
  return (
    <Card>
      <CardHeader><CardTitle>Appearance and security</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Theme</p>
          <ThemeToggle />
          <p className="text-xs text-foreground-muted">Saved in this browser only.</p>
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Multi-factor authentication</p>
          <MfaEnrollment />
        </div>
      </CardContent>
    </Card>
  );
}

const JOB_TONE = { succeeded: "success", running: "info", queued: "neutral", retry: "warning", dead: "danger" } as const;
const BACKUP_TONE = { ok: "success", stale: "warning", failed: "danger" } as const;

function SystemStatus() {
  const api = useApi();
  const venueId = useVenueId();
  const tz = useVenue().timezone;
  const jobs = useQuery({ queryKey: [...queryKeys.venue(venueId).ops, "jobs"], queryFn: ({ signal }) => api.ops.jobsStatus(venueId, { signal }) });
  const backups = useQuery({ queryKey: [...queryKeys.venue(venueId).ops, "backups"], queryFn: ({ signal }) => api.ops.backupsStatus(venueId, { signal }) });
  return (
    <Card>
      <CardHeader><CardTitle>System status</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <section aria-label="Background jobs" className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Background jobs</h3>
          {jobs.isPending ? <LoadingState label="Loading jobs" rows={2} /> : jobs.error ? <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} /> : jobs.data.jobs.length === 0 ? (
            <p className="text-sm text-foreground-muted">No jobs reported.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {jobs.data.jobs.map((j) => (
                <li key={j.name} className="flex items-center justify-between gap-2">
                  <span>{j.name}</span>
                  <span className="flex items-center gap-2">
                    <Badge tone={JOB_TONE[j.state]}>{j.state}</Badge>
                    <span className="text-xs text-foreground-muted">{j.lastRunAt ? formatInstant(j.lastRunAt, tz) : "Never run"}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label="Backups" className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Backups</h3>
          {backups.isPending ? <LoadingState label="Loading backups" rows={1} /> : backups.error ? <ErrorState error={backups.error} onRetry={() => void backups.refetch()} /> : (
            <p className="flex items-center gap-2 text-sm">
              <Badge tone={BACKUP_TONE[backups.data.state]}>{backups.data.state}</Badge>
              <span className="text-foreground-muted">Last backup: {backups.data.lastBackupAt ? formatInstant(backups.data.lastBackupAt, tz) : "none yet"}</span>
            </p>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
