"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { Icon } from "@/design-system/icons";
import { ApiError, describeError } from "@/lib/api";
import type { ConfigDoc, ConfigKind } from "@/lib/api/schemas";
import { useVenue, useVenueId } from "@/lib/auth/session";
import { zonedLocalToIso } from "@/features/bookings/time";
import { RESOLUTIONS } from "./resolutions";
import { formatInstant } from "@/lib/formatting";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";

export { RESOLUTIONS };

interface Preview {
  key: string;
  affectedBookingIds: string[];
  validationErrors: { path: string; message: string }[];
}

const stringify = (v: unknown) => (typeof v === "object" && v !== null ? JSON.stringify(v) : String(v));

/**
 * Publish flow shared by Pricing, Working hours and Settings: impact preview,
 * explicit resolution, publish with expectedVersion, version conflict handling,
 * and the list of published versions.
 */
export function ConfigPublishPanel({
  kind,
  doc,
  draft,
  dirty,
  invalidReason,
  onReload,
  onUseAsDraft,
  partialNotice,
  onPartialPublish,
}: {
  kind: ConfigKind;
  doc: ConfigDoc;
  /** Values that would be published, or null when the form has errors. */
  draft: Record<string, unknown> | null;
  dirty: boolean;
  /** Shown when the draft cannot be published because the form is invalid. */
  invalidReason?: string;
  /** Called after the user chooses to discard edits and load the latest version. */
  onReload: () => void;
  /** Copy an older version into the form as a new draft. */
  onUseAsDraft: (values: Record<string, unknown>) => void;
  /**
   * A partial publish changes the document version, which remounts the screen that owns this
   * panel and would drop local state. The owner keeps the message above the remount boundary
   * and passes it back here. Omit both props to keep the message in the panel.
   */
  partialNotice?: string | null;
  onPartialPublish?: (message: string | null) => void;
}) {
  const api = useApi();
  const venueId = useVenueId();
  const tz = useVenue().timezone;
  const { toast } = useToast();
  const qc = useQueryClient();
  const [effectiveLocal, setEffectiveLocal] = useState("");
  const effectiveAt = effectiveLocal ? zonedLocalToIso(effectiveLocal, tz) : null;
  const effectiveInvalid = effectiveLocal !== "" && effectiveAt === null;
  const draftKey = JSON.stringify([draft, effectiveLocal]);
  const [storedPreview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [resolution, setResolution] = useState<string | undefined>();
  const [forceResolution, setForceResolution] = useState(false);
  const [stale, setStale] = useState<ConfigDoc | null>(null);
  const [storedError, setPublishError] = useState<{ key: string; message: string } | null>(null);
  // A preview and a publish error only describe the exact draft they were made for.
  const preview = storedPreview && storedPreview.key === draftKey ? storedPreview : null;
  const publishError = storedError && storedError.key === draftKey ? storedError.message : null;

  const versions = useQuery({
    queryKey: queryKeys.venue(venueId).configVersions(kind),
    queryFn: ({ signal }) => api.config.versions(venueId, kind, { signal }),
  });

  const publish = useVenueMutation({
    intent: `config.publish.${kind}`,
    mutationFn: (c, v: { values: Record<string, unknown>; resolution?: string; effectiveAt?: string; expectedVersion: number }) =>
      c.api.config.publish(c.venueId, kind, { values: v.values, resolution: v.resolution, effectiveAt: v.effectiveAt }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
    invalidate: (v) => [queryKeys.venue(v).config(kind)],
  });

  const runPreview = async () => {
    if (!draft || effectiveInvalid) return;
    setPreviewing(true);
    setPreviewError(null);
    try {
      const r = await api.config.preview(venueId, kind, draft, effectiveAt ?? undefined);
      setPreview({ key: draftKey, ...r });
    } catch (e) {
      setPreviewError(describeError(e).message);
    } finally {
      setPreviewing(false);
    }
  };

  const affected = preview?.affectedBookingIds ?? [];
  const needsResolution = affected.length > 0 || forceResolution;
  const previewErrors = preview?.validationErrors ?? [];
  const canPublish = Boolean(draft) && !effectiveInvalid && dirty && preview !== null && previewErrors.length === 0 && (!needsResolution || Boolean(resolution));

  const doPublish = async () => {
    if (!draft) return;
    setPublishError(null);
    onPartialPublish?.(null);
    try {
      const next = await publish.mutateAsync({ values: draft, resolution: needsResolution ? resolution : undefined, effectiveAt: effectiveAt ?? undefined, expectedVersion: doc.version });
      toast({ title: `Version ${next.version} published`, tone: "success" });
      setPreview(null);
      setForceResolution(false);
      setResolution(undefined);
      setEffectiveLocal("");
      void versions.refetch();
    } catch (e) {
      if (e instanceof ApiError && e.code === "VERSION_CONFLICT") {
        try {
          setStale(await api.config.get(venueId, kind));
        } catch {
          setStale(doc);
        }
      } else if (e instanceof ApiError && e.code === "CONFIG_PARTIAL_PUBLISH") {
        // Some kinds are already live: show which, and refresh so the form reflects the server.
        if (onPartialPublish) onPartialPublish(e.message);
        else setPublishError({ key: draftKey, message: e.message });
        void qc.invalidateQueries({ queryKey: queryKeys.venue(venueId).config(kind) });
        void versions.refetch();
      } else if (e instanceof ApiError && e.code === "CONFIG_BOOKING_CONFLICT") {
        setForceResolution(true);
        setPublishError({ key: draftKey, message: "Existing bookings are affected. Choose how to resolve them, then publish again." });
      } else {
        setPublishError({ key: draftKey, message: describeError(e).message });
      }
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Publish</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-foreground-muted">
          Current version <strong>{doc.version}</strong>, {doc.publishedAt ? `published ${formatInstant(doc.publishedAt, tz)}` : "nothing published yet"}. Publishing creates version {doc.version + 1}. Existing versions are kept.
        </p>

        {stale ? (
          <div role="alert" data-testid="version-conflict" className="flex flex-col gap-2 rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">
            <p className="font-medium">Someone else published version {stale.version} while you were editing</p>
            <p>Your changes were not published. Load the latest version and apply your changes again.</p>
            <div className="flex gap-2">
              <Button icon="close"
                size="sm"
                onClick={() => {
                  setStale(null);
                  setPreview(null);
                  onReload();
                }}
              >
                Discard my edits and load version {stale.version}
              </Button>
              <Button icon="close" size="sm" variant="secondary" onClick={() => setStale(null)}>Keep editing</Button>
            </div>
          </div>
        ) : null}

        <FormField
          label="Effective from"
          error={effectiveInvalid ? "Enter a valid date and time" : undefined}
          help={`Venue time (${tz}). Leave empty to apply now. A later time schedules the version; bookings made before then keep their quote. Past times are rejected.`}
        >
          <Input type="datetime-local" value={effectiveLocal} onChange={(e) => setEffectiveLocal(e.target.value)} />
        </FormField>

        {invalidReason && dirty ? <p role="alert" className="text-sm text-tone-danger-fg">{invalidReason}</p> : null}
        {previewError ? <p role="alert" className="text-sm text-tone-danger-fg">Could not preview: {previewError}</p> : null}

        {preview ? (
          <div data-testid="impact-preview" className="flex flex-col gap-2 rounded-md border p-3 text-sm">
            {previewErrors.length > 0 ? (
              <div role="alert" className="text-tone-danger-fg">
                <p className="font-medium">The server rejected these values</p>
                <ul className="ml-4 list-disc">{previewErrors.map((e) => <li key={e.path}>{e.path}: {e.message}</li>)}</ul>
              </div>
            ) : (
              <p className="flex items-center gap-1"><Icon name="success" className="h-4 w-4" /> Values are valid.</p>
            )}
            <p>
              {affected.length === 0
                ? "No existing bookings are affected."
                : `${affected.length} existing booking${affected.length === 1 ? " is" : "s are"} affected: ${affected.slice(0, 5).join(", ")}${affected.length > 5 ? ", and more" : ""}.`}
            </p>
          </div>
        ) : null}

        {needsResolution ? (
          <div className="flex flex-col gap-2">
            <FormField label="How should affected bookings be resolved?" required help="Pending policy decision: these options are provisional until the business rule is confirmed.">
              <Select options={RESOLUTIONS} value={resolution ?? ""} onValueChange={setResolution} placeholder="Choose a resolution" />
            </FormField>
          </div>
        ) : null}
        {partialNotice ? <p role="alert" data-testid="partial-publish" className="rounded-md border border-tone-warning-border bg-tone-warning-bg p-3 text-sm text-tone-warning-fg">{partialNotice}</p> : null}
        {publishError ? <p role="alert" className="text-sm text-tone-danger-fg">{publishError}</p> : null}

        <div className="flex flex-wrap gap-2">
          <Button icon="view" variant="secondary" loading={previewing} disabled={!draft || !dirty} onClick={runPreview}>
            Preview impact
          </Button>
          <Button icon="save" loading={publish.isPending} disabled={!canPublish} onClick={doPublish}>
            Publish version {doc.version + 1}
          </Button>
        </div>
        {!preview && draft && dirty ? <p className="text-xs text-foreground-muted">Preview the impact before publishing.</p> : null}

        <details className="rounded-md border p-3">
          <summary className="cursor-pointer text-sm font-medium">Version history</summary>
          <div className="mt-3">
            {versions.isPending ? (
              <LoadingState label="Loading versions" rows={2} />
            ) : versions.error ? (
              <p role="alert" className="text-sm text-tone-danger-fg">Could not load versions: {describeError(versions.error).message}</p>
            ) : (
              <ol aria-label="Published versions" className="flex flex-col gap-3">
                {versions.data.map((v) => (
                  <li key={v.version} className="flex flex-col gap-1 border-b pb-2 text-sm last:border-b-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">Version {v.version}{v.version === doc.version ? " (current)" : ""}</span>
                      <span className="text-foreground-muted">{v.publishedAt ? formatInstant(v.publishedAt, tz) : ""}</span>
                    </div>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs text-foreground-muted">
                      {Object.entries(v.values).map(([k, val]) => (
                        <div key={k} className="contents">
                          <dt>{k}</dt>
                          <dd className="break-all">{stringify(val)}</dd>
                        </div>
                      ))}
                    </dl>
                    {v.version !== doc.version && Object.keys(v.values).length > 0 ? (
                      <Button icon="edit" size="sm" variant="ghost" className="self-start" onClick={() => onUseAsDraft(v.values)}>
                        Use as draft
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
