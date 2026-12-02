"use client";

import { useQuery } from "@tanstack/react-query";
import { ResourceCrudScreen } from "@/features/resource-kit/ResourceCrudScreen";
import { localInputToIso, type FormValues } from "@/features/resource-kit/fields";
import { useLookup } from "@/features/resource-kit/lookups";
import { holdingBookings } from "@/features/resource-kit/usage";
import { formatInstant } from "@/lib/formatting";
import { useVenue, useVenueId } from "@/lib/auth/session";
import type { Asset, MaintenanceRecord, Station } from "@/lib/api/schemas";
import { useApi } from "@/lib/query/hooks";
import { queryKeys } from "@/lib/query/keys";
import { maintenanceConflicts } from "./conflicts";

interface Lookups {
  stations: Station[];
  assets: Asset[];
  tz: string;
}

const NONE = "none";

function intervalOf(values: FormValues): { start: string; end: string } | null {
  const s = String(values.startAt ?? "");
  const e = String(values.endAt ?? "");
  if (!s || !e) return null;
  return { start: localInputToIso(s), end: localInputToIso(e) };
}

function ConflictPreview({ values, tz }: { values: FormValues; tz: string }) {
  const api = useApi();
  const venueId = useVenueId();
  const q = useQuery({
    queryKey: queryKeys.venue(venueId).bookings.list({ usage: "holding", limit: 100 }),
    queryFn: () => api.bookings.list(venueId, { limit: 100 }),
  });
  const iv = intervalOf(values);
  const stationId = values.stationId && values.stationId !== NONE ? String(values.stationId) : undefined;
  if (!stationId || !iv) return null;
  if (q.isPending) return <p role="status" className="text-sm text-foreground-muted">Checking bookings in this interval</p>;
  if (q.error) return <p role="alert" className="text-sm text-tone-danger-fg">Could not check bookings. The server will still reject conflicts.</p>;
  const hits = maintenanceConflicts(stationId, iv.start, iv.end, holdingBookings(q.data.items));
  if (hits.length === 0) return <p className="text-sm text-tone-success-fg" data-testid="maintenance-conflicts">No bookings overlap this interval.</p>;
  return (
    <div role="alert" data-testid="maintenance-conflicts" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
      <p className="font-medium">{hits.length} booking{hits.length === 1 ? "" : "s"} overlap this interval</p>
      <ul className="ml-4 list-disc">
        {hits.map((b) => (
          <li key={b.id}>{b.customerName}, {formatInstant(b.currentStartAt, tz)} to {formatInstant(b.currentEndAt, tz, { timeStyle: "short" })}</li>
        ))}
      </ul>
      <p className="mt-1">Shift or cancel these bookings first, or choose another interval.</p>
    </div>
  );
}

function useMaintenanceLookups(): { data: Lookups; loading: boolean; error: unknown } {
  const st = useLookup("stations");
  const as = useLookup("assets");
  const tz = useVenue().timezone;
  return { data: { stations: st.items, assets: as.items, tz }, loading: st.loading || as.loading, error: st.error ?? as.error };
}

export function MaintenanceScreen() {
  return (
    <ResourceCrudScreen
      path="/maintenance"
      kind="maintenance"
      noun="maintenance window"
      useLookups={useMaintenanceLookups}
      fields={({ stations, assets }) => [
        { name: "stationId", label: "Station", kind: "select", nullValue: NONE, options: [{ value: NONE, label: "No station" }, ...stations.map((s) => ({ value: s.id, label: s.name }))], help: "Choose a station, an asset, or both." },
        { name: "assetId", label: "Asset", kind: "select", nullValue: NONE, options: [{ value: NONE, label: "No asset" }, ...assets.map((a) => ({ value: a.id, label: a.name }))] },
        { name: "startAt", label: "Starts", kind: "datetime", required: true },
        { name: "endAt", label: "Ends", kind: "datetime", required: true },
        { name: "note", label: "Note", kind: "textarea" },
      ]}
      columns={({ stations, assets, tz }) => [
        {
          id: "target",
          header: "Target",
          accessorFn: (r: MaintenanceRecord) =>
            [r.stationId ? stations.find((s) => s.id === r.stationId)?.name ?? "Unknown station" : null, r.assetId ? assets.find((a) => a.id === r.assetId)?.name ?? "Unknown asset" : null]
              .filter(Boolean)
              .join(" and ") || "None",
        },
        { id: "start", header: "Starts", accessorFn: (r: MaintenanceRecord) => formatInstant(r.startAt, tz) },
        { id: "end", header: "Ends", accessorFn: (r: MaintenanceRecord) => formatInstant(r.endAt, tz) },
        { id: "note", header: "Note", accessorFn: (r: MaintenanceRecord) => r.note ?? "None" },
      ]}
      validate={(values, ctx) => {
        const errors: Record<string, string> = {};
        const iv = intervalOf(values);
        const hasStation = values.stationId && values.stationId !== NONE;
        const hasAsset = values.assetId && values.assetId !== NONE;
        if (!hasStation && !hasAsset) errors.stationId = "Choose a station or an asset";
        if (iv && new Date(iv.end) <= new Date(iv.start)) errors.endAt = "The end must be after the start";
        if (iv && !errors.endAt && hasStation) {
          const hits = maintenanceConflicts(String(values.stationId), iv.start, iv.end, ctx.bookings);
          if (hits.length) errors.stationId = `${hits.length} booking${hits.length === 1 ? " overlaps" : "s overlap"} this interval. Shift or cancel them first.`;
        }
        return Object.keys(errors).length ? errors : null;
      }}
      formExtra={(values, l) => <ConflictPreview values={values} tz={l.tz} />}
      archiveImpact={async () => ({ blocking: [], warnings: ["The station or asset becomes available again for this interval."] })}
    />
  );
}
