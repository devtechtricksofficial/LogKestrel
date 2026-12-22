import { z } from 'zod';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const STEPS = [
  SECOND,
  5 * SECOND,
  10 * SECOND,
  30 * SECOND,
  MINUTE,
  2 * MINUTE,
  5 * MINUTE,
  10 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  24 * HOUR,
];
const MAX_RANGE = 31 * 24 * HOUR;

export const TimeRange = z
  .object({ from: z.coerce.date(), to: z.coerce.date() })
  .refine((r) => r.from < r.to, 'from must be before to')
  .refine((r) => r.to.getTime() - r.from.getTime() <= MAX_RANGE, 'The range can cover at most 31 days');
export type TimeRange = z.infer<typeof TimeRange>;

/** Picks a round bucket width giving at most `target` buckets, and lists their start times. */
export function bucketize(range: TimeRange, target = 60, minimum = SECOND) {
  const from = range.from.getTime();
  const to = range.to.getTime();
  const bucketMs = STEPS.find((s) => s >= minimum && (to - from) / s <= target) ?? (STEPS.at(-1) as number);
  const starts: number[] = [];
  for (let t = Math.floor(from / bucketMs) * bucketMs; t < to; t += bucketMs) starts.push(t);
  return { bucketMs, starts, index: (t: number) => Math.floor((t - (starts[0] as number)) / bucketMs) };
}

/** Aggregation expression: the epoch-ms start of the bucket a document falls in. */
export const bucketExpression = (bucketMs: number) => {
  const ms = { $toLong: '$ts' };
  return { $subtract: [ms, { $mod: [ms, bucketMs] }] };
};
