import type { Histogram, MetricSeries } from '@logkestrel/shared';
import clsx from 'clsx';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useMemo, useState } from 'react';
import { formatBucket, formatCount, formatFull } from '../lib/format.ts';
import { useWidth } from '../lib/hooks.ts';

/* ---------- Shared pieces ---------- */

/** Round axis ticks from zero to just above the maximum. */
export function niceTicks(max: number, count = 3): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * magnitude >= raw) ?? 10) * magnitude;
  const ticks = [0];
  while ((ticks.at(-1) as number) < max) ticks.push(Number((ticks.length * step).toPrecision(12)));
  return ticks;
}

/** Evenly spaced x labels, each as wide as `minWidth`, never colliding. */
function xLabelIndexes(count: number, width: number, minWidth = 110): number[] {
  const every = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(width / minWidth))));
  return Array.from({ length: Math.ceil(count / every) }, (_, i) => i * every);
}

function Tooltip({
  x,
  width,
  title,
  children,
}: {
  x: number;
  width: number;
  title: string;
  children: ReactNode;
}) {
  const flip = x > width / 2;
  return (
    <div
      className="pointer-events-none absolute top-1 z-10 min-w-40 rounded-md border bg-surface px-3 py-2 text-[13px] shadow-lg"
      style={flip ? { right: width - x + 12 } : { left: x + 12 }}
    >
      <p className="mb-1 whitespace-nowrap text-ink-2">{title}</p>
      {children}
    </div>
  );
}

function TooltipRow({ color, value, label }: { color: string; value: string; label: string }) {
  return (
    <p className="flex items-center gap-2 whitespace-nowrap">
      <span className="h-0.5 w-3 rounded-full" style={{ background: color }} />
      <span className="font-semibold">{value}</span>
      <span className="text-ink-2">{label}</span>
    </p>
  );
}

export function DataTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="max-h-72 overflow-auto border-t">
      <table className="w-full text-[13px] tabular-nums">
        <thead className="sticky top-0 bg-surface text-ink-2">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={clsx('px-4 py-1.5 font-medium', i ? 'text-right' : 'text-left')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]} className="border-t">
              {row.map((cell, i) => (
                <td
                  key={head[i]}
                  className={clsx('whitespace-nowrap px-4 py-1', i ? 'text-right' : 'text-left')}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TableToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className="text-[13px] text-ink-2 underline-offset-4 hover:text-ink hover:underline"
    >
      {on ? 'Hide table' : 'Show as table'}
    </button>
  );
}

/* ---------- Log volume ---------- */

export const VOLUME_SERIES = [
  { key: 'error', label: 'Error and fatal', color: 'var(--error)' },
  { key: 'warn', label: 'Warn', color: 'var(--warn)' },
  { key: 'rest', label: 'Info and debug', color: 'var(--info)' },
] as const;

export function VolumeLegend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-2">
      {VOLUME_SERIES.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-xs" style={{ background: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

const AXIS = 44;

/**
 * Stacked bars that double as the time navigator: drag across to zoom, or click one bar.
 * Errors sit on the baseline, where small amounts can be compared.
 */
export function VolumeChart({
  data,
  height = 150,
  stale,
  onSelect,
}: {
  data: Histogram;
  height?: number;
  stale?: boolean;
  onSelect: (from: string, to: string) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);

  const { buckets, bucketMs } = data;
  const plotWidth = Math.max(0, width - AXIS);
  const plotHeight = height - 24;
  const ticks = niceTicks(Math.max(...buckets.map((b) => b.total)));
  const top = ticks.at(-1) as number;
  const band = plotWidth / Math.max(1, buckets.length);
  const barWidth = Math.min(24, Math.max(1, band - 2));

  const bars = useMemo(
    () =>
      buckets.map((b) => {
        let y = plotHeight;
        const parts = { error: b.error, warn: b.warn, rest: b.total - b.error - b.warn };
        const drawn = VOLUME_SERIES.filter((s) => parts[s.key] > 0);
        return drawn.map((s, i) => {
          // A lone error among thousands of logs must not round down to nothing.
          const h = Math.max(2, (parts[s.key] / top) * (plotHeight - 6));
          y -= h;
          const segment = { ...s, y, h, last: i === drawn.length - 1 };
          y -= 1; // surface gap between segments
          return segment;
        });
      }),
    [buckets, plotHeight, top],
  );

  const indexAt = (e: PointerEvent<SVGSVGElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left - AXIS;
    return Math.min(buckets.length - 1, Math.max(0, Math.floor(x / band)));
  };
  const select = (a: number, b: number) => {
    const first = buckets[Math.min(a, b)];
    const last = buckets[Math.max(a, b)];
    if (first && last) onSelect(first.start, new Date(Date.parse(last.start) + bucketMs).toISOString());
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) {
      e.preventDefault();
      const next = Math.min(buckets.length - 1, Math.max(0, (hover ?? buckets.length) + step));
      setAnchor(e.shiftKey ? (anchor ?? hover ?? next) : null);
      setHover(next);
    } else if (e.key === 'Enter' && hover !== null) {
      select(anchor ?? hover, hover);
      setAnchor(null);
    }
  };

  const hovered = hover === null ? undefined : buckets[hover];
  const lo = Math.min(anchor ?? 0, hover ?? 0);
  const hi = Math.max(anchor ?? 0, hover ?? 0);

  return (
    <div ref={ref} className={clsx('relative transition-opacity', stale && 'opacity-60')} style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys read values, matching what hover shows
          tabIndex={0}
          aria-label="Log volume over time. Use the arrow keys to read bars, hold Shift to select several, and press Enter to zoom."
          className="cursor-crosshair touch-pan-y select-none"
          onKeyDown={onKeyDown}
          onBlur={() => {
            setHover(null);
            setAnchor(null);
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setHover(indexAt(e));
            setAnchor(indexAt(e));
          }}
          onPointerMove={(e) => setHover(indexAt(e))}
          onPointerUp={(e) => {
            if (anchor !== null) select(anchor, indexAt(e));
            setAnchor(null);
          }}
          onPointerCancel={() => setAnchor(null)}
          onPointerLeave={() => anchor === null && setHover(null)}
        >
          {ticks.map((t) => {
            const y = plotHeight - (t / top) * (plotHeight - 6);
            return (
              <g key={t}>
                <line x1={AXIS} x2={width} y1={y} y2={y} stroke={t ? 'var(--line)' : 'var(--line-strong)'} />
                <text x={AXIS - 8} y={y + 4} textAnchor="end" className="fill-ink-3 text-[11px] tabular-nums">
                  {formatCount(t)}
                </text>
              </g>
            );
          })}
          <g transform={`translate(${AXIS},0)`}>
            {hover !== null && (
              <rect
                x={(anchor === null ? hover : lo) * band}
                width={(anchor === null ? 1 : hi - lo + 1) * band}
                height={plotHeight}
                fill="var(--ink)"
                opacity={anchor === null ? 0.07 : 0.14}
              />
            )}
            {bars.map((segments, i) => (
              <g key={buckets[i]?.start} transform={`translate(${i * band + (band - barWidth) / 2},0)`}>
                {segments.map((s) => (
                  <path
                    key={s.key}
                    fill={s.color}
                    d={barPath(barWidth, s.y, s.h, s.last ? Math.min(3, s.h, barWidth / 2) : 0)}
                  />
                ))}
              </g>
            ))}
            {xLabelIndexes(buckets.length, plotWidth).map((i) => (
              <text key={i} x={i * band} y={height - 5} className="fill-ink-3 text-[11px]">
                {formatBucket(buckets[i]?.start ?? '', bucketMs)}
              </text>
            ))}
          </g>
        </svg>
      )}
      {hovered && hover !== null && (
        <Tooltip x={AXIS + (hover + 0.5) * band} width={width} title={formatBucket(hovered.start, bucketMs)}>
          <TooltipRow color="var(--error)" value={formatFull(hovered.error)} label="error and fatal" />
          <TooltipRow color="var(--warn)" value={formatFull(hovered.warn)} label="warn" />
          <TooltipRow
            color="var(--info)"
            value={formatFull(hovered.total - hovered.error - hovered.warn)}
            label="info and debug"
          />
        </Tooltip>
      )}
    </div>
  );
}

const barPath = (w: number, y: number, h: number, r: number) =>
  `M0,${y + h}V${y + r}Q0,${y} ${r},${y}H${w - r}Q${w},${y} ${w},${y + r}V${y + h}Z`;

/* ---------- Lines ---------- */

export interface LineSeries extends MetricSeries {
  color: string;
}

export function LineChart({
  label,
  timestamps,
  bucketMs,
  series,
  format,
  hover,
  onHover,
  stale,
  height = 190,
}: {
  label: string;
  timestamps: string[];
  bucketMs: number;
  series: LineSeries[];
  format: (n: number) => string;
  /** Lifted out so charts that share an x axis share a crosshair. */
  hover: { index: number; chart: string } | null;
  onHover: (hover: { index: number; chart: string } | null) => void;
  stale?: boolean;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const plotWidth = Math.max(0, width - AXIS - 8);
  const plotHeight = height - 24;
  const ticks = niceTicks(Math.max(0, ...series.flatMap((s) => s.points.map((p) => p ?? 0))));
  const top = ticks.at(-1) as number;
  const last = Math.max(1, timestamps.length - 1);
  const x = (i: number) => AXIS + (i / last) * plotWidth;
  const y = (v: number) => plotHeight - (v / top) * (plotHeight - 6);

  const path = (points: (number | null)[]) => {
    let pen = 'M';
    let d = '';
    points.forEach((p, i) => {
      if (p === null) {
        pen = 'M';
        return;
      }
      d += `${pen}${x(i).toFixed(1)},${y(p).toFixed(1)}`;
      pen = 'L';
    });
    return d;
  };

  const readout =
    hover?.chart === label
      ? series
          .map((s) => ({ ...s, value: s.points[hover.index] ?? null }))
          .filter((s): s is typeof s & { value: number } => s.value !== null)
          .sort((a, b) => b.value - a.value)
      : [];

  return (
    <div ref={ref} className={clsx('relative transition-opacity', stale && 'opacity-60')} style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys read values, matching what hover shows
          tabIndex={0}
          aria-label={`${label} per service over time. Use the arrow keys to read values.`}
          className="touch-pan-y"
          onKeyDown={(e) => {
            const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (!step) return;
            e.preventDefault();
            onHover({ chart: label, index: Math.min(last, Math.max(0, (hover?.index ?? last + 1) + step)) });
          }}
          onBlur={() => onHover(null)}
          onPointerMove={(e) => {
            const px = e.clientX - e.currentTarget.getBoundingClientRect().left - AXIS;
            onHover({
              chart: label,
              index: Math.min(last, Math.max(0, Math.round((px / plotWidth) * last))),
            });
          }}
          onPointerLeave={() => onHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={AXIS}
                x2={width}
                y1={y(t)}
                y2={y(t)}
                stroke={t ? 'var(--line)' : 'var(--line-strong)'}
              />
              <text
                x={AXIS - 8}
                y={y(t) + 4}
                textAnchor="end"
                className="fill-ink-3 text-[11px] tabular-nums"
              >
                {formatCount(t)}
              </text>
            </g>
          ))}
          {xLabelIndexes(timestamps.length, plotWidth).map((i) => (
            <text key={i} x={x(i)} y={height - 5} className="fill-ink-3 text-[11px]">
              {formatBucket(timestamps[i] ?? '', bucketMs)}
            </text>
          ))}
          {hover && (
            <line x1={x(hover.index)} x2={x(hover.index)} y1={0} y2={plotHeight} stroke="var(--ink-3)" />
          )}
          {series.map((s) => (
            <path
              key={s.service}
              d={path(s.points)}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {hover &&
            series.map((s) => {
              const p = s.points[hover.index];
              return p == null ? null : (
                <circle
                  key={s.service}
                  cx={x(hover.index)}
                  cy={y(p)}
                  r={4}
                  fill={s.color}
                  stroke="var(--surface)"
                  strokeWidth={2}
                />
              );
            })}
        </svg>
      )}
      {hover && readout.length > 0 && (
        <Tooltip
          x={x(hover.index)}
          width={width}
          title={formatBucket(timestamps[hover.index] ?? '', bucketMs)}
        >
          {readout.map((s) => (
            <TooltipRow key={s.service} color={s.color} value={format(s.value)} label={s.service} />
          ))}
        </Tooltip>
      )}
    </div>
  );
}

/** Error counts in miniature. Decorative: the number next to it carries the value. */
export function Sparkbars({ values, max }: { values: number[]; max: number }) {
  const w = 120;
  const h = 24;
  const step = w / Math.max(1, values.length);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden className="block">
      <line x1={0} x2={w} y1={h - 0.5} y2={h - 0.5} stroke="var(--line)" />
      {values.map((v, i) => {
        if (!v) return null;
        const barHeight = Math.max(2, (v / Math.max(1, max)) * h);
        return (
          <rect
            key={i}
            x={i * step}
            y={h - barHeight}
            width={Math.max(1, step - 0.5)}
            height={barHeight}
            fill="var(--error)"
          />
        );
      })}
    </svg>
  );
}
