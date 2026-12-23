import {
  addTerm,
  type Facets,
  type Histogram,
  type LiveBatch,
  type LogEntry,
  type LogPage,
  parseQuery,
  type QueryField,
  selectedValues,
  toggleValue,
} from '@logkestrel/shared';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import clsx from 'clsx';
import { ArrowUp, Pause, Play, RefreshCw } from 'lucide-react';
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { VolumeChart } from '../components/charts.tsx';
import { LogDetail } from '../components/log-detail.tsx';
import { QueryInput } from '../components/query-input.tsx';
import { TimeRangePicker } from '../components/time-range-picker.tsx';
import {
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  LEVEL_FILL,
  LevelText,
  Skeleton,
} from '../components/ui.tsx';
import { api, withParams } from '../lib/api.ts';
import { formatClock, formatCount, formatDay, formatFull } from '../lib/format.ts';
import { useEventStream, useTitle } from '../lib/hooks.ts';
import { resolveRange, useTimeRange, writeRange } from '../lib/time-range.ts';

const ROW = 30;
const LIVE_BUFFER = 1_000;

function useQueryText() {
  const [params, setParams] = useSearchParams();
  const setQ = useCallback(
    (q: string) =>
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        if (q) next.set('q', q);
        else next.delete('q');
        return next;
      }),
    [setParams],
  );
  return { q: params.get('q') ?? '', setQ };
}

export function LogsPage() {
  useTitle('Logs');
  const { q, setQ } = useQueryText();
  const { range, setRange } = useTimeRange();
  const [params, setParams] = useSearchParams();
  const live = params.get('live') === '1';
  const invalid = parseQuery(q).errors.length > 0;
  const enabled = !invalid;

  const setLive = (on: boolean) =>
    setParams((prev) => {
      // Live tail always ends at "now", so leave a fixed window behind.
      const next = on && 'from' in range ? writeRange(prev, { preset: '15m' }) : new URLSearchParams(prev);
      if (on) next.set('live', '1');
      else next.delete('live');
      return next;
    });
  const zoom = (from: string, to: string) =>
    setParams((prev) => {
      const next = writeRange(prev, { from, to });
      next.delete('live');
      return next;
    });

  const histogram = useQuery({
    queryKey: ['histogram', q, range],
    queryFn: ({ signal }) => api.get<Histogram>('/logs/histogram', { q, ...resolveRange(range) }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: live ? 5_000 : false,
    enabled,
  });
  const facets = useQuery({
    queryKey: ['facets', q, range],
    queryFn: ({ signal }) => api.get<Facets>('/logs/facets', { q, ...resolveRange(range) }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: live ? 5_000 : false,
    enabled,
  });
  const history = useInfiniteQuery({
    queryKey: ['logs', q, range],
    queryFn: ({ pageParam, signal }) =>
      api.get<LogPage>('/logs', { q, ...resolveRange(range), cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 60_000,
    enabled: enabled && !live,
  });

  const refresh = () => {
    void histogram.refetch();
    void facets.refetch();
    void history.refetch();
  };

  return (
    <div className="flex flex-1 flex-col lg:h-[calc(100dvh-3.6rem)] lg:flex-none">
      <h1 className="sr-only">Logs</h1>
      <div className="flex flex-wrap items-start gap-2 border-b bg-surface px-4 py-3 sm:px-6">
        <QueryInput value={q} onSubmit={setQ} />
        <TimeRangePicker
          value={range}
          onChange={
            live
              ? (r) => {
                  setLive(false);
                  setRange(r);
                }
              : setRange
          }
        />
        <Button variant={live ? 'primary' : 'secondary'} aria-pressed={live} onClick={() => setLive(!live)}>
          {live ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
          {live ? 'Stop live tail' : 'Live tail'}
        </Button>
        {!live && (
          <IconButton label="Refresh results" onClick={refresh} busy={history.isRefetching}>
            <RefreshCw size={16} className={clsx(history.isRefetching && 'animate-spin')} />
          </IconButton>
        )}
      </div>

      <div className="border-b bg-surface px-4 pt-3 pb-1 sm:px-6">
        {histogram.data ? (
          <VolumeChart
            data={histogram.data}
            height={104}
            stale={histogram.isPlaceholderData}
            onSelect={zoom}
          />
        ) : (
          <Skeleton className="h-[104px]" />
        )}
      </div>

      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <FacetPanel facets={facets.data} q={q} onChange={setQ} />
        {live && enabled ? (
          <LiveList key={q} q={q} onFilter={setQ} />
        ) : history.error && !history.data ? (
          <div className="flex-1 bg-surface">
            <ErrorState error={history.error} onRetry={() => void history.refetch()} />
          </div>
        ) : (
          <LogList
            // A new search starts at the top instead of the old scroll position.
            key={`${q}|${JSON.stringify(range)}`}
            logs={history.data?.pages.flatMap((p) => p.items)}
            q={q}
            onFilter={setQ}
            stale={history.isPlaceholderData}
            loadingMore={history.isFetchingNextPage}
            onEnd={() => {
              if (history.hasNextPage && !history.isFetchingNextPage && !history.isPlaceholderData)
                void history.fetchNextPage();
            }}
            empty={
              <EmptyState title="No logs match">
                <p>Try a longer time range or fewer filters.</p>
                {q && (
                  <Button className="mt-3" onClick={() => setQ('')}>
                    Clear the search
                  </Button>
                )}
              </EmptyState>
            }
          />
        )}
      </div>
    </div>
  );
}

function FacetPanel({
  facets,
  q,
  onChange,
}: {
  facets: Facets | undefined;
  q: string;
  onChange: (q: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const group = (
    title: string,
    field: QueryField,
    values: { value: string; count: number }[] | undefined,
  ) => {
    const selected = selectedValues(q, field);
    // Keep selected values visible even when they currently match nothing, so they can be switched off.
    const missing = selected
      .filter((s) => !values?.some((v) => v.value === s))
      .map((value) => ({ value, count: 0 }));
    const max = Math.max(1, ...(values?.map((v) => v.count) ?? []));
    return (
      <fieldset key={field} className="mb-5">
        <legend className="mb-1 px-1.5 font-semibold text-[13px]">{title}</legend>
        {!values && <Skeleton className="h-24" />}
        {[...(values ?? []), ...missing].map(({ value, count }) => (
          <label
            key={value}
            className="relative flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-hover"
          >
            <input
              type="checkbox"
              className="size-3.5 accent-ink"
              checked={selected.includes(value)}
              onChange={() => onChange(toggleValue(q, field, value))}
            />
            <span className="min-w-0 flex-1 truncate">{value}</span>
            <span className="text-[13px] text-ink-2 tabular-nums">{formatCount(count)}</span>
            <span
              aria-hidden
              className={clsx(
                'absolute bottom-0 left-7 h-px',
                field === 'level' ? LEVEL_FILL[value as LogEntry['level']] : 'bg-info',
              )}
              style={{ width: `calc((100% - 2.1rem) * ${count / max})` }}
            />
          </label>
        ))}
      </fieldset>
    );
  };
  return (
    <aside
      aria-label="Filters"
      className="shrink-0 border-r bg-surface px-3 max-lg:border-b lg:w-60 lg:overflow-y-auto lg:py-3"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="w-full py-2 text-left font-medium lg:hidden"
      >
        {open ? 'Hide filters' : 'Filter by level, service or host'}
      </button>
      <div className={clsx(!open && 'max-lg:hidden')}>
        <p className="mb-4 px-1.5 text-ink-2">
          <span className="font-semibold text-ink">{facets ? formatFull(facets.total) : '…'}</span> matching
          logs
        </p>
        {group('Level', 'level', facets?.level)}
        {group('Service', 'service', facets?.service)}
        {group('Host', 'host', facets?.host)}
      </div>
    </aside>
  );
}

/** Services report at slightly different moments, so arrival order isn't quite time order. */
function mergeNewest(current: LogEntry[], incoming: LogEntry[]): LogEntry[] {
  const byId = new Map([...incoming, ...current].map((log) => [log.id, log]));
  return [...byId.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, LIVE_BUFFER);
}

/** Newest first. While you're scrolled down reading, new lines wait behind a button instead of moving the page. */
function LiveList({ q, onFilter }: { q: string; onFilter: (q: string) => void }) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [waiting, setWaiting] = useState<LogEntry[]>([]);
  const [dropped, setDropped] = useState(0);
  const [atTop, setAtTop] = useState(true);
  const scrollTo = useRef<() => void>(() => {});

  const state = useEventStream<LiveBatch>(withParams('/logs/stream', { q }), 'logs', (batch) => {
    setDropped((n) => n + batch.dropped);
    (atTop ? setLogs : setWaiting)((current) => mergeNewest(current, batch.items));
  });
  // Start with recent context, so a quiet service doesn't open on an empty screen.
  useEffect(() => {
    const abort = new AbortController();
    api
      .get<LogPage>('/logs', { q, limit: 100, ...resolveRange({ preset: '1h' }) }, abort.signal)
      .then((page) => setLogs((current) => mergeNewest(current, page.items)))
      .catch(() => {}); // the stream itself reports connection problems
    return () => abort.abort();
  }, [q]);
  const catchUp = useCallback(() => {
    setWaiting((held) => {
      if (held.length) setLogs((current) => mergeNewest(current, held));
      return [];
    });
  }, []);

  return (
    <LogList
      logs={logs}
      q={q}
      onFilter={onFilter}
      animate
      scrollRef={scrollTo}
      onTopChange={(top) => {
        setAtTop(top);
        if (top) catchUp();
      }}
      banner={
        <div
          role="status"
          className="flex h-9 items-center gap-2 border-b bg-sunken px-4 text-[13px] text-ink-2"
        >
          <span
            className={clsx('size-2 rounded-full', state === 'open' ? 'animate-pulse bg-good' : 'bg-warn')}
          />
          {state === 'open'
            ? `Live. Showing the newest ${formatFull(LIVE_BUFFER)} at most`
            : state === 'lost'
              ? 'Connection lost. Reconnecting…'
              : 'Connecting…'}
          {dropped > 0 && <span>({formatFull(dropped)} skipped, too fast to show)</span>}
          {waiting.length > 0 && (
            <Button className="ml-auto h-7" onClick={() => scrollTo.current()}>
              <ArrowUp size={14} aria-hidden /> {formatFull(waiting.length)} new
            </Button>
          )}
        </div>
      }
      empty={
        <EmptyState title="Waiting for logs">
          New lines that match your search appear here as they arrive.
        </EmptyState>
      }
    />
  );
}

function LogList({
  logs,
  q,
  onFilter,
  stale,
  loadingMore,
  onEnd,
  empty,
  banner,
  animate,
  scrollRef,
  onTopChange,
}: {
  logs: LogEntry[] | undefined;
  q: string;
  onFilter: (q: string) => void;
  stale?: boolean;
  loadingMore?: boolean;
  onEnd?: () => void;
  empty: ReactNode;
  banner?: ReactNode;
  animate?: boolean;
  scrollRef?: RefObject<() => void>;
  onTopChange?: (atTop: boolean) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<LogEntry | null>(null);
  const count = logs?.length ?? 0;
  const rows = useVirtualizer({
    count,
    getScrollElement: () => viewport.current,
    estimateSize: () => ROW,
    overscan: 20,
    getItemKey: (i) => logs?.[i]?.id ?? i,
  });
  const needles = useMemo(
    () => parseQuery(q).terms.flatMap((t) => (t.type === 'text' && !t.negate ? [t.value] : [])),
    [q],
  );

  const items = rows.getVirtualItems();
  const lastVisible = items.at(-1)?.index ?? 0;
  useEffect(() => {
    if (count && lastVisible >= count - 30) onEnd?.();
  }, [lastVisible, count, onEnd]);
  useEffect(() => {
    if (scrollRef) scrollRef.current = () => viewport.current?.scrollTo({ top: 0 });
  }, [scrollRef]);

  const move = (step: number) => {
    const at = selected ? (logs ?? []).findIndex((l) => l.id === selected.id) : -1;
    const next = Math.min(count - 1, Math.max(0, at + step));
    const log = logs?.[next];
    if (!log) return;
    setSelected(log);
    rows.scrollToIndex(next);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col bg-surface">
        {banner}
        {!logs ? (
          <div className="grid gap-2 p-4">
            {Array.from({ length: 12 }, (_, i) => (
              <Skeleton key={i} className="h-5" />
            ))}
          </div>
        ) : count === 0 ? (
          empty
        ) : (
          <div
            ref={viewport}
            role="listbox"
            aria-label="Logs, newest first. Use the arrow keys to move and Escape to close details."
            aria-activedescendant={selected ? `log-${selected.id}` : undefined}
            tabIndex={0}
            onScroll={(e) => onTopChange?.(e.currentTarget.scrollTop < ROW)}
            onKeyDown={(e) => {
              const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
              if (step) {
                e.preventDefault();
                move(step);
              } else if (e.key === 'Escape') setSelected(null);
            }}
            className={clsx(
              'min-h-0 flex-1 overflow-auto font-mono text-[12.5px] outline-offset-[-2px] transition-opacity max-lg:h-[70dvh] max-lg:flex-none',
              stale && 'opacity-60',
            )}
          >
            <div className="relative min-w-full" style={{ height: rows.getTotalSize() }}>
              {items.map((item) => {
                const log = logs[item.index];
                if (!log) return null;
                const isSelected = log.id === selected?.id;
                const newDay =
                  item.index > 0 &&
                  formatDay(logs[item.index - 1]?.timestamp ?? '') !== formatDay(log.timestamp);
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the listbox
                  // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the listbox
                  <div
                    key={item.key}
                    id={`log-${log.id}`}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => setSelected(isSelected ? null : log)}
                    style={{ height: ROW, transform: `translateY(${item.start}px)` }}
                    className={clsx(
                      'absolute top-0 left-0 flex w-full cursor-pointer items-center gap-3 border-b pr-4',
                      isSelected ? 'bg-hover' : log.level === 'fatal' ? 'bg-error-wash' : 'hover:bg-sunken',
                      newDay && 'border-t-2 border-t-line-strong',
                      animate && item.index < 40 && 'animate-[arrive_1.2s_ease-out]',
                    )}
                  >
                    <span className={clsx('h-full w-1 shrink-0', LEVEL_FILL[log.level])} />
                    <time
                      dateTime={log.timestamp}
                      className="shrink-0 text-ink-3"
                      title={formatDay(log.timestamp)}
                    >
                      <span className="max-sm:hidden">{formatDay(log.timestamp)} </span>
                      {formatClock(log.timestamp, true)}
                    </time>
                    <span className="w-10 shrink-0">
                      <LevelText level={log.level} />
                    </span>
                    <span className="w-28 shrink-0 truncate text-ink-2 max-sm:hidden">{log.service}</span>
                    <span className="truncate">
                      <Highlight text={log.message.split('\n')[0] ?? ''} needles={needles} />
                    </span>
                  </div>
                );
              })}
            </div>
            {loadingMore && <p className="p-3 text-center text-ink-3">Loading older logs…</p>}
          </div>
        )}
      </div>
      {selected && (
        <LogDetail
          key={selected.id}
          log={selected}
          onClose={() => setSelected(null)}
          onFilter={(term) => onFilter(addTerm(q, term))}
          onReplace={onFilter}
        />
      )}
    </div>
  );
}

function Highlight({ text, needles }: { text: string; needles: string[] }) {
  if (needles.length === 0) return text;
  const pattern = new RegExp(
    `(${needles.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'gi',
  );
  // split() with one capture group puts the matches at odd positions.
  return text.split(pattern).map((piece, i) => (i % 2 ? <mark key={i}>{piece}</mark> : piece));
}
