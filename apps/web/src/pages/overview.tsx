import { formatConditionValue, type Incident, type Overview } from '@logkestrel/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DataTable, Sparkbars, TableToggle, VolumeChart, VolumeLegend } from '../components/charts.tsx';
import { PageHeader } from '../components/shell.tsx';
import { TimeRangePicker } from '../components/time-range-picker.tsx';
import { EmptyState, ErrorState, Panel, SeverityIcon, Skeleton } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { formatAgo, formatBucket, formatCount, formatFull, formatMs, formatPercent } from '../lib/format.ts';
import { useIncidents, useTitle } from '../lib/hooks.ts';
import { incidentLink, logsLink } from '../lib/links.ts';
import { type RangeSelection, resolveRange, useTimeRange } from '../lib/time-range.ts';

const rangeParams = (range: RangeSelection): Record<string, string> =>
  'preset' in range ? { range: range.preset } : range;

/** The answer to "is anything wrong right now?", before any chart. */
function Situation({ incidents }: { incidents: Incident[] | undefined }) {
  if (!incidents) return <Skeleton className="h-16" />;
  const active = incidents.filter((i) => i.status !== 'resolved');
  if (active.length === 0) {
    const last = incidents[0]?.resolvedAt;
    return (
      <div className="flex flex-wrap items-baseline gap-x-3 rounded-lg border bg-surface px-4 py-3.5">
        <span className="flex items-center gap-2 font-semibold text-lg">
          <span className="size-2.5 rounded-full bg-good" aria-hidden />
          No open incidents
        </span>
        {last && <span className="text-ink-2">The last one ended {formatAgo(last)}.</span>}
      </div>
    );
  }
  return (
    <ul className="grid gap-2">
      {active.map((i) => (
        <li key={i.id}>
          <Link
            to={incidentLink(i)}
            className={clsx(
              'flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-4 py-3',
              i.severity === 'critical'
                ? 'border-error/50 bg-error-wash hover:border-error'
                : 'border-line-strong bg-surface hover:border-ink-3',
            )}
          >
            <span className="flex items-center gap-2.5 font-semibold text-lg">
              <SeverityIcon severity={i.severity} />
              {i.ruleName}
            </span>
            <span className="text-ink-2">
              {formatConditionValue(i.condition, i.value)} now, limit{' '}
              {formatConditionValue(i.condition, i.condition.threshold)}. Started {formatAgo(i.openedAt)}
              {i.acknowledgedBy ? `, ${i.acknowledgedBy} is on it` : ''}.
            </span>
            <span className="ml-auto flex items-center gap-1 font-medium">
              Investigate <ArrowRight size={16} aria-hidden />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Figure({
  label,
  value,
  now,
  before,
  delta,
  upIsBad,
}: {
  label: string;
  value: string;
  now: number;
  before: number;
  delta: string;
  upIsBad?: boolean;
}) {
  const direction = Math.sign(now - before);
  const Arrow = direction > 0 ? ArrowUp : ArrowDown;
  return (
    <div className="px-4 py-3.5">
      <dt className="text-ink-2">{label}</dt>
      <dd>
        <span className="font-semibold text-3xl tracking-tight">{value}</span>
        <span
          className={clsx(
            'mt-0.5 flex items-center gap-1 text-[13px]',
            upIsBad && direction > 0
              ? 'text-error-text'
              : upIsBad && direction < 0
                ? 'text-good-text'
                : 'text-ink-2',
          )}
        >
          {before === 0 || direction === 0 ? (
            before === 0 ? (
              'No earlier data to compare'
            ) : (
              'Same as the period before'
            )
          ) : (
            <>
              <Arrow size={14} aria-hidden />
              <span className="sr-only">{direction > 0 ? 'up' : 'down'}</span>
              {delta} vs the period before
            </>
          )}
        </span>
      </dd>
    </div>
  );
}

function change(now: number, before: number): string {
  if (!before) return '';
  return now / before >= 10
    ? `${formatCount(Math.round(now / before))}×`
    : formatPercent(Math.abs(now / before - 1) * 100);
}

export function OverviewPage() {
  useTitle('Overview');
  const { range, setRange } = useTimeRange();
  const navigate = useNavigate();
  const [table, setTable] = useState(false);
  const incidents = useIncidents();
  const { data, error, isPlaceholderData, refetch } = useQuery({
    queryKey: ['overview', range],
    queryFn: ({ signal }) => api.get<Overview>('/overview', resolveRange(range), signal),
    placeholderData: keepPreviousData,
    refetchInterval: 'preset' in range ? 10_000 : false,
  });
  const link = rangeParams(range);
  const maxTrend = Math.max(1, ...(data?.services.flatMap((s) => s.trend) ?? []));

  return (
    <div className="mx-auto grid w-full max-w-[1400px] gap-4 p-4 sm:p-6">
      <PageHeader title="Overview">
        <TimeRangePicker value={range} onChange={setRange} />
      </PageHeader>
      <Situation incidents={incidents.data} />

      {error && !data ? (
        <Panel>
          <ErrorState error={error} onRetry={() => void refetch()} />
        </Panel>
      ) : !data ? (
        <>
          <Skeleton className="h-28" />
          <Skeleton className="h-60" />
          <Skeleton className="h-72" />
        </>
      ) : data.totals.logs === 0 ? (
        <Panel>
          <EmptyState title="No logs in this period">
            Pick a longer time range, or{' '}
            <Link to="/services" className="underline underline-offset-4">
              connect a service
            </Link>{' '}
            to start sending logs.
          </EmptyState>
        </Panel>
      ) : (
        <>
          <Panel>
            <dl className="grid divide-line max-sm:divide-y sm:grid-cols-3 sm:divide-x">
              <Figure
                label="Logs"
                value={formatCount(data.totals.logs)}
                now={data.totals.logs}
                before={data.previous.logs}
                delta={change(data.totals.logs, data.previous.logs)}
              />
              <Figure
                label="Errors"
                value={formatCount(data.totals.errors)}
                now={data.totals.errors}
                before={data.previous.errors}
                delta={change(data.totals.errors, data.previous.errors)}
                upIsBad
              />
              <Figure
                label="Error rate"
                value={formatPercent(data.totals.errorRate)}
                now={data.totals.errorRate}
                before={data.previous.errorRate}
                delta={`${Math.abs(data.totals.errorRate - data.previous.errorRate).toFixed(1)} points`}
                upIsBad
              />
            </dl>
          </Panel>

          <Panel
            title="Log volume"
            action={
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <VolumeLegend />
                <TableToggle on={table} onToggle={() => setTable(!table)} />
              </div>
            }
          >
            <div className="px-4 pt-2 pb-3">
              <VolumeChart
                data={data.histogram}
                height={190}
                stale={isPlaceholderData}
                onSelect={(from, to) => void navigate(logsLink('', { from, to }))}
              />
              <p className="mt-1 text-[13px] text-ink-3">
                Click a bar, or drag across several, to open those logs.
              </p>
            </div>
            {table && (
              <DataTable
                head={['Time', 'All logs', 'Warn', 'Error and fatal']}
                rows={data.histogram.buckets.map((b) => [
                  formatBucket(b.start, data.histogram.bucketMs),
                  formatFull(b.total),
                  formatFull(b.warn),
                  formatFull(b.error),
                ])}
              />
            )}
          </Panel>

          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Services">
              <div className="overflow-x-auto pb-2">
                <table className="w-full">
                  <thead className="text-left text-[13px] text-ink-2">
                    <tr className="border-b">
                      <th className="px-4 py-2 font-medium">Service</th>
                      <th className="px-4 py-2 text-right font-medium">Error rate</th>
                      <th className="px-4 py-2 font-medium max-sm:hidden">Errors over time</th>
                      <th className="px-4 py-2 text-right font-medium">p95</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.services.map((s) => (
                      <tr key={s.service} className="border-b last:border-0 hover:bg-hover">
                        <td className="px-4 py-2.5">
                          <Link
                            to={logsLink(`service:${s.service}`, link)}
                            className="font-medium underline-offset-4 hover:underline"
                          >
                            {s.service}
                          </Link>
                          <span className="block text-[13px] text-ink-3">{formatCount(s.total)} logs</span>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          <span className="font-medium">{formatPercent(s.errorRate)}</span>
                          <span className="block text-[13px] text-ink-3">{formatFull(s.errors)} errors</span>
                        </td>
                        <td className="px-4 py-2.5 max-sm:hidden">
                          <Sparkbars values={s.trend} max={maxTrend} />
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {s.latency === null ? 'No data' : formatMs(s.latency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel title="Most frequent errors">
              {data.topErrors.length === 0 ? (
                <EmptyState title="No errors in this period" />
              ) : (
                <ol className="mt-2 border-t">
                  {data.topErrors.map((e) => (
                    <li key={e.fingerprint} className="border-b last:border-0">
                      <Link
                        to={logsLink(`fingerprint:${e.fingerprint}`, link)}
                        className="flex items-start gap-4 px-4 py-2.5 hover:bg-hover"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 break-words font-mono text-[13px]">
                            {e.message.split('\n')[0]}
                          </span>
                          <span className="text-[13px] text-ink-3">
                            {e.service}, last seen {formatAgo(e.lastSeen)}
                          </span>
                        </span>
                        <span className="font-semibold tabular-nums">{formatFull(e.count)}</span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
