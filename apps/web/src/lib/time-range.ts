import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

export const PRESETS = {
  '15m': { label: 'Last 15 minutes', ms: 15 * 60_000 },
  '1h': { label: 'Last hour', ms: 3_600_000 },
  '6h': { label: 'Last 6 hours', ms: 6 * 3_600_000 },
  '24h': { label: 'Last 24 hours', ms: 24 * 3_600_000 },
  '7d': { label: 'Last 7 days', ms: 7 * 24 * 3_600_000 },
} as const;
export type Preset = keyof typeof PRESETS;

export type RangeSelection = { preset: Preset } | { from: string; to: string };

/** Presets slide with the clock, so they are only turned into dates at the moment of a request. */
export function resolveRange(selection: RangeSelection): { from: string; to: string } {
  if ('from' in selection) return selection;
  const now = Date.now();
  return {
    from: new Date(now - PRESETS[selection.preset].ms).toISOString(),
    to: new Date(now).toISOString(),
  };
}

const isDate = (value: string | null): value is string => !!value && !Number.isNaN(Date.parse(value));

export function readRange(params: URLSearchParams): RangeSelection {
  const from = params.get('from');
  const to = params.get('to');
  if (isDate(from) && isDate(to) && from < to) return { from, to };
  const preset = params.get('range') ?? '';
  return { preset: preset in PRESETS ? (preset as Preset) : '24h' };
}

export function writeRange(params: URLSearchParams, selection: RangeSelection): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of ['range', 'from', 'to']) next.delete(key);
  if ('preset' in selection) next.set('range', selection.preset);
  else {
    next.set('from', selection.from);
    next.set('to', selection.to);
  }
  return next;
}

/** The time range lives in the URL: it survives reloads, back steps out of a zoom, and links share it. */
export function useTimeRange() {
  const [params, setParams] = useSearchParams();
  const key = ['range', 'from', 'to'].map((k) => params.get(k)).join('|');
  // `key` stands for the parts of params that matter
  const range = useMemo(() => readRange(params), [key]);
  const setRange = useCallback(
    (selection: RangeSelection) => setParams((prev) => writeRange(prev, selection)),
    [setParams],
  );
  return { range, setRange };
}
