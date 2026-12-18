"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { useMemo } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { DataTable } from "@/components/ui/data-table";
import { DatePicker } from "@/components/ui/date-picker";
import { FilterToolbar } from "@/components/ui/filter-toolbar";
import { FormField } from "@/components/ui/form-field";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { BarChartCard, LineChartCard } from "@/components/ui/chart";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatMoney } from "@/lib/formatting";
import { useReport } from "@/lib/query/hooks";
import { useUrlState } from "@/lib/url-state";
import { ReportRunsPanel } from "@/features/documents/ReportRunsPanel";
import { ExportPanel } from "./ExportPanel";
import { REPORT_TYPES, addDays, buildChartModel, currencyOf, humanize, isMoneyKey, isReportType, moneyAxis, summaryEntries, validateRange } from "./report-model";

function venueToday(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function ReportsScreen() {
  const venue = useVenue();
  const { can } = useSession();
  const today = venueToday(venue.timezone);
  const [f, setF, reset] = useUrlState({ type: "revenue", from: addDays(today, -6), to: today });
  const type = isReportType(f.type) ? f.type : "revenue";
  const rangeError = validateRange(f.from, f.to);
  const report = useReport({ type, from: f.from, to: f.to }, !rangeError);

  const model = useMemo(() => buildChartModel(report.data?.series ?? []), [report.data]);
  const currency = currencyOf(report.data);
  const stats = useMemo(() => (report.data ? summaryEntries(report.data.summary) : []), [report.data]);
  const typeLabel = REPORT_TYPES.find((t) => t.value === type)?.label ?? type;
  const period = `${f.from} to ${f.to}`;
  const timeLike = model.xKey === "date";
  const Chart = timeLike ? LineChartCard : BarChartCard;

  const columns = useMemo<ColumnDef<Record<string, string | number>, unknown>[]>(() => {
    const first = model.data[0];
    if (!first) return [];
    return Object.keys(first).map((k) => ({
      id: k,
      header: humanize(k),
      cell: ({ row }) => {
        const v = row.original[k];
        return typeof v === "number" && isMoneyKey(k) ? <span className="tabular-nums">{formatMoney({ amountMinor: String(Math.round(v)), currency })}</span> : String(v);
      },
    }));
  }, [model.data, currency]);

  return (
    <ScreenFrame path="/reports">
      <div className="flex flex-col gap-4">
        <div role="group" aria-label="Report type" className="flex flex-wrap gap-2">
          {REPORT_TYPES.map((t) => (
            <Button iconless key={t.value} size="sm" variant={t.value === type ? "primary" : "secondary"} aria-pressed={t.value === type} onClick={() => setF({ type: t.value })}>
              {t.label}
            </Button>
          ))}
        </div>
        <FilterToolbar label="Report filters" onReset={reset} className="items-start">
          <FormField label="From">
            <DatePicker value={f.from} onChange={(v) => setF({ from: v })} />
          </FormField>
          <FormField label="To" error={rangeError ?? undefined}>
            <DatePicker value={f.to} onChange={(v) => setF({ to: v })} invalid={Boolean(rangeError)} />
          </FormField>
        </FilterToolbar>
        {report.data ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {stats.map((s) => <StatCard key={s.key} label={s.label} value={s.value} />)}
          </div>
        ) : null}
        {rangeError ? null : (
          <>
            {model.moneySeries.length > 0 || report.isPending || report.error ? (
              <Chart
                title={`${typeLabel}: amounts`}
                description={`${typeLabel} amounts for ${period}.`}
                data={model.data}
                xKey={model.xKey}
                series={model.moneySeries}
                loading={report.isPending}
                error={report.error}
                onRetry={() => report.refetch()}
                formatValue={moneyAxis(currency)}
              />
            ) : null}
            {model.countSeries.length > 0 ? (
              <BarChartCard
                title={`${typeLabel}: counts`}
                description={`${typeLabel} counts for ${period}.`}
                data={model.data}
                xKey={model.xKey}
                series={model.countSeries}
              />
            ) : null}
            {report.data && model.data.length === 0 ? (
              <p role="status" className="text-sm text-foreground-muted">No data for {period}.</p>
            ) : null}
            {report.data && model.data.length > 0 ? (
              <DataTable caption={`${typeLabel} data`} columns={columns} data={model.data} getRowId={(r) => String(r[model.xKey])} />
            ) : null}
          </>
        )}
        {can("finance.manage") ? <ExportPanel type={type} from={f.from} to={f.to} disabled={Boolean(rangeError)} /> : null}
        <ReportRunsPanel />
      </div>
    </ScreenFrame>
  );
}
