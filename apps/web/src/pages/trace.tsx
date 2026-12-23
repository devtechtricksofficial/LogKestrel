import { addTerm, type LogEntry, type Trace } from '@logkestrel/shared';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { CircleAlert, List } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { niceTicks } from '../components/charts.tsx';
import { LogDetail } from '../components/log-detail.tsx';
import { PageHeader } from '../components/shell.tsx';
import {
  buttonClass,
  EmptyState,
  ErrorState,
  LEVEL_FILL,
  LevelText,
  Panel,
  Skeleton,
} from '../components/ui.tsx';
import { api, RequestError } from '../lib/api.ts';
import { formatDateTime, formatMs } from '../lib/format.ts';
import { useTitle } from '../lib/hooks.ts';
import { logsLink } from '../lib/links.ts';
import { buildTimeline, type Timeline } from '../lib/timeline.ts';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function Lanes({
  timeline,
  active,
  onHover,
  onSelect,
}: {
  timeline: Timeline;
  active: string | null;
  onHover: (id: string | null) => void;
  onSelect: (log: LogEntry) => void;
}) {
  const { duration, lanes, longestWait } = timeline;
  const percent = (ms: number) => (duration ? (ms / duration) * 100 : 0);
  const ticks = niceTicks(duration, 4).filter((t) => t <= duration);
  const waitEnd = longestWait && timeline.events.find((e) => e.log.id === longestWait.before.id)?.at;

  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-x-3 px-4 pt-2 pb-4 sm:grid-cols-[9rem_1fr]">
      <span />
      <div className="relative mr-2 h-6 text-[11px] text-ink-3 tabular-nums" aria-hidden>
        {ticks.map((t, i) => (
          <span
            key={t}
            className={clsx(
              'absolute whitespace-nowrap',
              i > 0 && '-translate-x-1/2',
              i % 2 && 'max-sm:hidden',
            )}
            style={{ left: `${percent(t)}%` }}
          >
            {formatMs(t)}
          </span>
        ))}
      </div>
      {lanes.map((lane) => (
        <div key={lane.service} className="contents">
          <span className="flex h-10 min-w-0 items-center gap-1.5 border-t">
            <span className="truncate font-medium">{lane.service}</span>
            {lane.failed && (
              <CircleAlert size={15} className="shrink-0 text-error-text" aria-label="has errors" />
            )}
          </span>
          <div className="relative mr-2 h-10 border-t">
            {ticks.map((t) => (
              <span
                key={t}
                aria-hidden
                className="absolute inset-y-0 w-px bg-line"
                style={{ left: `${percent(t)}%` }}
              />
            ))}
            {longestWait && waitEnd != null && (
              <span
                aria-hidden
                className="absolute inset-y-0 bg-ink/5"
                style={{
                  left: `${percent(waitEnd - longestWait.ms)}%`,
                  width: `${percent(longestWait.ms)}%`,
                }}
              />
            )}
            <span
              className="absolute top-1/2 h-2 min-w-2 -translate-y-1/2 rounded-full bg-info"
              title={`${lane.service}: active for ${formatMs(lane.to - lane.from)}`}
              style={{ left: `${percent(lane.from)}%`, width: `${percent(lane.to - lane.from)}%` }}
            />
            {lane.events.map(({ log, at }) => (
              // The list below offers the same logs to the keyboard, in reading order.
              <button
                key={log.id}
                type="button"
                tabIndex={-1}
                aria-label={`${log.level} at ${formatMs(at)}: ${log.message.split('\n')[0]}`}
                title={`${formatMs(at)}  ${log.message.split('\n')[0]}`}
                onMouseEnter={() => onHover(log.id)}
                onMouseLeave={() => onHover(null)}
                onClick={() => onSelect(log)}
                className="absolute top-1/2 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center"
                style={{
                  left: `${percent(at)}%`,
                  zIndex: log.level === 'error' || log.level === 'fatal' ? 2 : 1,
                }}
              >
                <span
                  className={clsx(
                    'rounded-full ring-2 transition-[width,height]',
                    active === log.id ? 'size-4 ring-ink' : 'size-2.5 ring-surface',
                    log.level === 'info' || log.level === 'debug' ? 'bg-ink-3' : LEVEL_FILL[log.level],
                  )}
                />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function TracePage() {
  useTitle('Request timeline');
  const { traceId = '' } = useParams();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<LogEntry | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const { data, error, refetch } = useQuery({
    queryKey: ['trace', traceId],
    queryFn: ({ signal }) => api.get<Trace>(`/traces/${encodeURIComponent(traceId)}`, {}, signal),
  });
  const timeline = useMemo(() => data && buildTimeline(data.logs), [data]);

  if (error instanceof RequestError && error.status === 404) {
    return (
      <EmptyState title="This request isn't stored">
        Its logs may have expired, or the link is incomplete.{' '}
        <Link to="/logs" className="underline underline-offset-4">
          Search the logs
        </Link>
      </EmptyState>
    );
  }

  const errors = data?.logs.filter((l) => l.level === 'error' || l.level === 'fatal').length ?? 0;
  const day = 86_400_000;
  // A fixed window around the trace, so the link still works once it is older than any preset.
  const window = timeline && {
    from: new Date(timeline.start - day / 24).toISOString(),
    to: new Date(timeline.start + timeline.duration + day / 24).toISOString(),
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div className="mx-auto grid w-full min-w-0 max-w-[1400px] content-start gap-4 p-4 sm:p-6">
        <PageHeader title="Request timeline">
          {window && (
            <Link to={logsLink(`trace:${traceId}`, window)} className={buttonClass()}>
              <List size={16} aria-hidden /> Open in logs
            </Link>
          )}
        </PageHeader>

        {error ? (
          <Panel>
            <ErrorState error={error} onRetry={() => void refetch()} />
          </Panel>
        ) : !data || !timeline ? (
          <>
            <Skeleton className="h-20" />
            <Skeleton className="h-60" />
          </>
        ) : (
          <>
            <div>
              <p className="text-lg">
                <strong>{formatMs(timeline.duration)}</strong> across{' '}
                {plural(timeline.lanes.length, 'service')},{' '}
                {errors ? (
                  <span className="font-semibold text-error-text">{plural(errors, 'error')}</span>
                ) : (
                  'no errors'
                )}
                .
                {timeline.longestWait && (
                  <span className="text-ink-2">
                    {' '}
                    The longest wait was {formatMs(timeline.longestWait.ms)}, before{' '}
                    {timeline.longestWait.before.service} logged again.
                  </span>
                )}
              </p>
              <p className="break-all text-ink-2">
                {formatDateTime(new Date(timeline.start), true)}, trace{' '}
                <span className="font-mono text-[13px]">{traceId}</span>
              </p>
              {data.truncated && (
                <p className="mt-1 text-warn-text">Only the first {data.logs.length} logs are shown.</p>
              )}
            </div>

            <Panel title="Services">
              <Lanes
                timeline={timeline}
                active={hovered ?? selected?.id ?? null}
                onHover={setHovered}
                onSelect={setSelected}
              />
              <p className="border-t px-4 py-2.5 text-[13px] text-ink-2">
                Bars run from a service's first log to its last. Dots are logs
                {timeline.longestWait ? ', and the shaded area is the longest wait.' : '.'}
              </p>
            </Panel>

            <Panel title="What happened">
              <ol className="mt-2 border-t font-mono text-[12.5px]">
                {timeline.events.map(({ log, at }) => (
                  <li key={log.id} className="border-b last:border-0">
                    {timeline.longestWait?.before.id === log.id && (
                      <p className="bg-sunken px-4 py-1 font-sans text-[13px] text-ink-2">
                        {formatMs(timeline.longestWait.ms)} of silence
                      </p>
                    )}
                    <button
                      type="button"
                      aria-pressed={selected?.id === log.id}
                      onClick={() => setSelected(selected?.id === log.id ? null : log)}
                      onMouseEnter={() => setHovered(log.id)}
                      onMouseLeave={() => setHovered(null)}
                      className={clsx(
                        'flex min-h-9 w-full items-center gap-3 pr-4 text-left outline-offset-[-2px]',
                        selected?.id === log.id || hovered === log.id ? 'bg-hover' : '',
                      )}
                    >
                      <span className={clsx('w-1 shrink-0 self-stretch', LEVEL_FILL[log.level])} />
                      <span className="w-16 shrink-0 text-right text-ink-3 tabular-nums">{formatMs(at)}</span>
                      <span className="w-10 shrink-0">
                        <LevelText level={log.level} />
                      </span>
                      <span className="w-28 shrink-0 truncate text-ink-2 max-sm:hidden">{log.service}</span>
                      <span className="min-w-0 break-words py-1.5">{log.message.split('\n')[0]}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </Panel>
          </>
        )}
      </div>
      {selected && (
        <div className="shrink-0 lg:sticky lg:top-14 lg:flex lg:h-[calc(100dvh-3.6rem)]">
          <LogDetail
            key={selected.id}
            log={selected}
            inTrace
            onClose={() => setSelected(null)}
            onFilter={(term) => void navigate(logsLink(addTerm('', term)))}
            onReplace={(q) => void navigate(logsLink(q))}
          />
        </div>
      )}
    </div>
  );
}
