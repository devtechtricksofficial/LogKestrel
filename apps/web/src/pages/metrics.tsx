import { METRIC_META, METRICS, type MetricName, type MetricsResponse } from '@logkestrel/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useState } from 'react';
import { Link } from 'react-router';
import { DataTable, LineChart, type LineSeries, TableToggle } from '../components/charts.tsx';
import { PageHeader } from '../components/shell.tsx';
import { TimeRangePicker } from '../components/time-range-picker.tsx';
import { EmptyState, ErrorState, Panel, Skeleton } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { formatBucket, formatMs } from '../lib/format.ts';
import { useServices, useTitle } from '../lib/hooks.ts';
import { resolveRange, useTimeRange } from '../lib/time-range.ts';

/** Colour slots available without repeating a hue. Later services share grey and rely on the tooltip. */
const SLOTS = 8;

const formatMetric = (metric: MetricName, n: number) =>
  metric === 'latency' ? formatMs(n) : metric === 'throughput' ? `${n.toFixed(1)} req/s` : `${n.toFixed(0)}%`;

export function MetricsPage() {
  useTitle('Metrics');
  const { range, setRange } = useTimeRange();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [hover, setHover] = useState<{ index: number; chart: string } | null>(null);
  const [table, setTable] = useState<MetricName | null>(null);
  const services = useServices();
  const { data, error, isPlaceholderData, refetch } = useQuery({
    queryKey: ['metrics', range],
    queryFn: ({ signal }) => api.get<MetricsResponse>('/metrics', resolveRange(range), signal),
    placeholderData: keepPreviousData,
    refetchInterval: 'preset' in range ? 15_000 : false,
  });

  // Colour belongs to the service, by its place in the full list, so hiding one never repaints the rest.
  const names = services.data?.map((s) => s.name) ?? [];
  const colorOf = (service: string) => {
    const slot = names.indexOf(service);
    return slot >= 0 && slot < SLOTS ? `var(--series-${slot + 1})` : 'var(--ink-3)';
  };
  const reporting = data?.metrics.cpu.map((s) => s.service) ?? [];
  const seriesFor = (metric: MetricName): LineSeries[] =>
    (data?.metrics[metric] ?? [])
      .filter((s) => !hidden.has(s.service))
      .map((s) => ({ ...s, color: colorOf(s.service) }));

  return (
    <div className="mx-auto grid w-full max-w-[1400px] gap-4 p-4 sm:p-6">
      <PageHeader title="Metrics">
        <TimeRangePicker value={range} onChange={setRange} />
      </PageHeader>

      {error && !data ? (
        <Panel>
          <ErrorState error={error} onRetry={() => void refetch()} />
        </Panel>
      ) : !data || !services.data ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {METRICS.map((m) => (
            <Skeleton key={m} className="h-64" />
          ))}
        </div>
      ) : reporting.length === 0 ? (
        <Panel>
          <EmptyState title="No metrics in this period">
            Pick a longer time range, or see{' '}
            <Link to="/services" className="underline underline-offset-4">
              Services
            </Link>{' '}
            for how to send samples.
          </EmptyState>
        </Panel>
      ) : (
        <>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">Services shown</legend>
            {reporting.map((service) => {
              const on = !hidden.has(service);
              return (
                <button
                  key={service}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    const next = new Set(hidden);
                    if (on) next.add(service);
                    else next.delete(service);
                    setHidden(next);
                  }}
                  className={clsx(
                    'flex h-8 items-center gap-2 rounded-md border px-2.5 hover:bg-hover',
                    on ? 'bg-surface' : 'text-ink-3 line-through',
                  )}
                >
                  <span
                    className="h-0.5 w-4 rounded-full"
                    style={{ background: on ? colorOf(service) : 'var(--line-strong)' }}
                  />
                  {service}
                </button>
              );
            })}
          </fieldset>
          <div className="grid gap-4 lg:grid-cols-2">
            {METRICS.map((metric) => {
              const { label, hint, unit } = METRIC_META[metric];
              const series = seriesFor(metric);
              return (
                <Panel
                  key={metric}
                  title={`${label} (${unit})`}
                  action={
                    <TableToggle
                      on={table === metric}
                      onToggle={() => setTable(table === metric ? null : metric)}
                    />
                  }
                >
                  <div className="px-4 pb-3">
                    <p className="mb-2 text-[13px] text-ink-3">{hint}</p>
                    <LineChart
                      label={label}
                      timestamps={data.timestamps}
                      bucketMs={data.bucketMs}
                      series={series}
                      format={(n) => formatMetric(metric, n)}
                      hover={hover}
                      onHover={setHover}
                      stale={isPlaceholderData}
                    />
                  </div>
                  {table === metric && (
                    <DataTable
                      head={['Time', ...series.map((s) => s.service)]}
                      rows={data.timestamps.map((t, i) => [
                        formatBucket(t, data.bucketMs),
                        ...series.map((s) => {
                          const p = s.points[i];
                          return p == null ? 'No data' : formatMetric(metric, p);
                        }),
                      ])}
                    />
                  )}
                </Panel>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
