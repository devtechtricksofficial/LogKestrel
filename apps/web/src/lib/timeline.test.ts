import type { LogEntry } from '@logkestrel/shared';
import { expect, test } from 'vitest';
import { buildTimeline } from './timeline.ts';

const log = (service: string, ms: number, over: Partial<LogEntry> = {}): LogEntry => ({
  id: `${service}-${ms}`,
  timestamp: new Date(1_000_000 + ms).toISOString(),
  level: 'info',
  service,
  host: 'h',
  message: 'm',
  traceId: 't',
  fingerprint: null,
  attributes: {},
  ...over,
});

test('lanes span each service, and a duration reaches back to when the work began', () => {
  const t = buildTimeline([
    log('checkout', 20),
    log('payments', 40),
    log('payments', 540, { level: 'error' }),
    log('gateway', 560, { attributes: { duration_ms: 560 } }),
  ]);
  expect(t.duration).toBe(560);
  expect(t.lanes.map(({ service, from, to, failed }) => [service, from, to, failed])).toEqual([
    ['gateway', 0, 560, false],
    ['checkout', 20, 20, false],
    ['payments', 40, 540, true],
  ]);
  expect(t.longestWait).toMatchObject({ ms: 500, before: { id: 'payments-540' } });
});

test('a single log is a timeline of zero length without a wait', () => {
  expect(buildTimeline([log('a', 0)])).toMatchObject({ duration: 0, longestWait: null });
});
