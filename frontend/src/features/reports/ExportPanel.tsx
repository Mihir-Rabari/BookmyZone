"use client";

import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { Icon } from "@/design-system/icons";
import { describeError } from "@/lib/api";
import type { ExportJob } from "@/lib/api/schemas";
import { useVenueId } from "@/lib/auth/session";
import { useApi, useVenueMutation } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";
import { decodeBase64, EXPORT_MAX_POLLS, EXPORT_POLL_MS, safeFilename } from "./export-url";

const FORMATS = [
  { value: "csv", label: "CSV" },
  { value: "xlsx", label: "XLSX" },
];
const JOB_LABEL: Record<ExportJob["status"], { label: string; tone: "info" | "success" | "danger"; icon: "clock" | "refresh" | "success" | "error" }> = {
  queued: { label: "Queued", tone: "info", icon: "clock" },
  running: { label: "Preparing file", tone: "info", icon: "refresh" },
  succeeded: { label: "Ready", tone: "success", icon: "success" },
  failed: { label: "Failed", tone: "danger", icon: "error" },
};

/** Asynchronous export: create a job, poll its status (bounded), offer a same-origin download. */
export function ExportPanel({ type, from, to, disabled }: { type: string; from: string; to: string; disabled?: boolean }) {
  const api = useApi();
  const venueId = useVenueId();
  const { toast } = useToast();
  const [format, setFormat] = useState<"csv" | "xlsx">("csv");
  const [jobId, setJobId] = useState<string | null>(null);
  const polls = useRef(0);
  const [gaveUp, setGaveUp] = useState(false);

  const create = useVenueMutation({
    intent: "export.create",
    mutationFn: (c, v: { type: string; format: "csv" | "xlsx"; filters: Record<string, string> }) =>
      c.api.exports.create(c.venueId, v, { idempotencyKey: c.idempotencyKey }),
    invalidate: () => [],
    options: {
      onSuccess: (job) => {
        polls.current = 0;
        setGaveUp(false);
        setJobId(job.id);
      },
      onError: (e) => toast({ tone: "danger", title: "Could not start the export", description: describeError(e).message }),
    },
  });

  const job = useQuery({
    queryKey: queryKeys.venue(venueId).exports(jobId ?? ""),
    enabled: Boolean(jobId),
    queryFn: ({ signal }) => api.exports.get(venueId, jobId!, { signal }),
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      if (status === "succeeded" || status === "failed") return false;
      polls.current += 1;
      if (polls.current > EXPORT_MAX_POLLS) {
        queueMicrotask(() => setGaveUp(true));
        return false;
      }
      return EXPORT_POLL_MS;
    },
  });

  const data = job.data;
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const download = async () => {
    if (!data) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const file = await api.exports.download(venueId, data.id);
      const url = URL.createObjectURL(new Blob([decodeBase64(file.contentBase64) as BlobPart], { type: file.contentType }));
      const a = document.createElement("a");
      a.href = url;
      a.download = safeFilename(file.filename);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setDownloadError(describeError(e).message);
    } finally {
      setDownloading(false);
    }
  };
  const busy = create.isPending || (Boolean(jobId) && !gaveUp && data?.status !== "succeeded" && data?.status !== "failed" && !job.error);

  return (
    <section aria-label="Export" className="flex flex-col gap-3 rounded-lg border bg-surface p-4">
      <h2 className="text-base font-semibold">Export this report</h2>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-32">
          <Select aria-label="Export format" options={FORMATS} value={format} onValueChange={(v) => setFormat(v as "csv" | "xlsx")} />
        </div>
        <Button
          variant="secondary"
          disabled={disabled || busy}
          loading={create.isPending}
          onClick={() => create.mutate({ type, format, filters: { from, to } })}
        >
          <Icon name="export" /> Start export
        </Button>
      </div>
      <div aria-live="polite" className="text-sm">
        {job.error ? (
          <p role="alert" className="text-tone-danger-fg">Could not read the export status: {describeError(job.error).message}</p>
        ) : data ? (
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone={JOB_LABEL[data.status].tone}><Icon name={JOB_LABEL[data.status].icon} className="h-3.5 w-3.5" /> {JOB_LABEL[data.status].label}</Badge>
            <span>{data.type} as {data.format.toUpperCase()}</span>
            {data.status === "succeeded" ? (
              <Button size="sm" variant="secondary" loading={downloading} onClick={() => void download()}>
                <Icon name="export" /> Download file
              </Button>
            ) : null}
            {downloadError ? <span role="alert" className="text-tone-danger-fg">Could not download the file: {downloadError}</span> : null}
            {data.expiresAt && data.status === "succeeded" ? <span className="text-foreground-muted">The file expires shortly after creation.</span> : null}
            {data.status === "failed" ? <span>Start the export again to retry.</span> : null}
            {gaveUp && data.status !== "succeeded" && data.status !== "failed" ? (
              <>
                <span>Still working. Automatic checks stopped.</span>
                <Button size="sm" variant="secondary" onClick={() => { polls.current = 0; setGaveUp(false); void job.refetch(); }}>Check again</Button>
              </>
            ) : null}
          </p>
        ) : (
          <p className="text-foreground-muted">Exports run in the background. You can keep working while the file is prepared.</p>
        )}
      </div>
    </section>
  );
}
