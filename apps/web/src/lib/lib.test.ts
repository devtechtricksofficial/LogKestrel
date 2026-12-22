import { expect, test } from 'vitest';
import { niceTicks } from '../components/charts.tsx';
import { formatCount, formatDuration, formatPercent } from './format.ts';
import { readRange, resolveRange, writeRange } from './time-range.ts';

test('axis ticks are round and cover the maximum', () => {
  expect(niceTicks(0)).toEqual([0, 1]);
  expect(niceTicks(7)).toEqual([0, 2.5, 5, 7.5]);
  expect(niceTicks(6_912)).toEqual([0, 2_500, 5_000, 7_500]);
});

test('time range survives a round trip through the URL and keeps other params', () => {
  const zoom = { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T01:00:00.000Z' };
  const params = writeRange(new URLSearchParams('q=level:error&range=1h'), zoom);
  expect(params.get('q')).toBe('level:error');
  expect(params.has('range')).toBe(false);
  expect(readRange(params)).toEqual(zoom);
  expect(readRange(writeRange(params, { preset: '6h' }))).toEqual({ preset: '6h' });
});

test('nonsense in the URL falls back to the last 24 hours', () => {
  expect(readRange(new URLSearchParams('range=soon'))).toEqual({ preset: '24h' });
  expect(readRange(new URLSearchParams('from=x&to=y'))).toEqual({ preset: '24h' });
  const { from, to } = resolveRange({ preset: '1h' });
  expect(Date.parse(to) - Date.parse(from)).toBe(3_600_000);
});

test('formats', () => {
  expect([formatCount(9_999), formatCount(12_900)]).toEqual(['9,999', '12.9K']);
  expect([formatPercent(0), formatPercent(2.94), formatPercent(28.4)]).toEqual(['0%', '2.9%', '28%']);
  expect([formatDuration(4_000), formatDuration(95 * 60_000)]).toEqual(['4 sec', '1 h 35 min']);
});
