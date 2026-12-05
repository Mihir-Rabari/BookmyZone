"use client";

import {
  Bar,
  BarChart as RBarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart as RLineChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "./card";
import { EmptyState, ErrorState, LoadingState } from "./states";

/** Series colors come from semantic chart tokens (light/dark aware via CSS variables). */
export const CHART_COLORS = [1, 2, 3, 4, 5, 6].map((n) => `var(--c-chart-${n})`);

export interface ChartSeries {
  key: string;
  label: string;
}

interface BaseChartProps {
  title: string;
  /** Plain-language summary for assistive tech; the data is also exposed as a table. */
  description: string;
  data: readonly Record<string, string | number>[];
  xKey: string;
  series: readonly ChartSeries[];
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  formatValue?: (v: number) => string;
  height?: number;
}

function ChartFrame({
  kind,
  ...p
}: BaseChartProps & { kind: "bar" | "line" }) {
  const { title, description, data, xKey, series, loading, error, onRetry, formatValue, height = 260 } = p;
  const axis = { stroke: "var(--c-foreground-subtle)", fontSize: 12 };
  const tooltipStyle = {
    background: "var(--c-surface)",
    border: "1px solid var(--c-border)",
    borderRadius: "var(--p-radius-md)",
    color: "var(--c-foreground)",
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <LoadingState label={`Loading ${title}`} rows={3} />
        ) : error ? (
          <ErrorState error={error} onRetry={onRetry} />
        ) : data.length === 0 ? (
          <EmptyState icon="reports" title="No data for this period" />
        ) : (
          <figure aria-label={title} className="m-0">
            <div style={{ height }} role="img" aria-label={`${title}. ${description}`}>
              <ResponsiveContainer width="100%" height="100%">
                {kind === "bar" ? (
                  <RBarChart data={data as Record<string, string | number>[]}>
                    <CartesianGrid stroke="var(--c-border)" vertical={false} />
                    <XAxis dataKey={xKey} tick={axis} stroke="var(--c-border)" />
                    <YAxis tick={axis} stroke="var(--c-border)" tickFormatter={formatValue} />
                    <RTooltip contentStyle={tooltipStyle} formatter={(v) => (formatValue ? formatValue(Number(v)) : String(v))} />
                    <Legend />
                    {series.map((s, i) => (
                      <Bar key={s.key} dataKey={s.key} name={s.label} fill={CHART_COLORS[i % CHART_COLORS.length]} radius={[4, 4, 0, 0]} />
                    ))}
                  </RBarChart>
                ) : (
                  <RLineChart data={data as Record<string, string | number>[]}>
                    <CartesianGrid stroke="var(--c-border)" vertical={false} />
                    <XAxis dataKey={xKey} tick={axis} stroke="var(--c-border)" />
                    <YAxis tick={axis} stroke="var(--c-border)" tickFormatter={formatValue} />
                    <RTooltip contentStyle={tooltipStyle} formatter={(v) => (formatValue ? formatValue(Number(v)) : String(v))} />
                    <Legend />
                    {series.map((s, i) => (
                      <Line key={s.key} dataKey={s.key} name={s.label} stroke={CHART_COLORS[i % CHART_COLORS.length]} strokeWidth={2} dot={{ r: 3 }} />
                    ))}
                  </RLineChart>
                )}
              </ResponsiveContainer>
            </div>
            <figcaption className="sr-only">
              <table>
                <caption>{title}</caption>
                <thead>
                  <tr>
                    <th scope="col">{xKey}</th>
                    {series.map((s) => (
                      <th key={s.key} scope="col">{s.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.map((row, i) => (
                    <tr key={i}>
                      <th scope="row">{row[xKey]}</th>
                      {series.map((s) => (
                        <td key={s.key}>{row[s.key]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </figcaption>
          </figure>
        )}
      </CardContent>
    </Card>
  );
}

export function BarChartCard(props: BaseChartProps) {
  return <ChartFrame kind="bar" {...props} />;
}
export function LineChartCard(props: BaseChartProps) {
  return <ChartFrame kind="line" {...props} />;
}
