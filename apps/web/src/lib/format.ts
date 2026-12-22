const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');

export const formatCount = (n: number) => (n < 10_000 ? full.format(n) : compact.format(n));
export const formatFull = (n: number) => full.format(n);
export const formatPercent = (n: number) => `${n.toFixed(n > 0 && n < 10 ? 1 : 0)}%`;

export function formatMs(ms: number): string {
  return ms < 1_000 ? `${Math.round(ms)} ms` : `${(ms / 1_000).toFixed(1)} s`;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export function formatClock(date: Date | string, precise = false): string {
  const d = new Date(date);
  const base = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return precise ? `${base}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}` : base;
}

const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' });
export const formatDay = (date: Date | string) => day.format(new Date(date));
export const formatDateTime = (date: Date | string, precise = false) =>
  `${formatDay(date)}, ${formatClock(date, precise)}`;

/** Axis and tooltip label for a bucket, only as detailed as the bucket is. */
export function formatBucket(date: string, bucketMs: number): string {
  if (bucketMs >= 86_400_000) return formatDay(date);
  if (bucketMs >= 60_000) return formatDateTime(date);
  return `${formatClock(date)}:${pad(new Date(date).getSeconds())}`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1_000))} sec`;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

export function formatAgo(date: string): string {
  const ms = Date.now() - new Date(date).getTime();
  return ms < 10_000 ? 'just now' : `${formatDuration(ms)} ago`;
}
