import { afterAll, beforeAll, expect, test } from 'vitest';
import type { LogDoc } from '../src/db/mongo.ts';
import { parseOrThrow, toMongoFilter } from '../src/modules/log-filter.ts';
import { startTestApp, type TestApp } from './harness.ts';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
  await t.ingest.logs(
    'shop',
    Array.from({ length: 300 }, (_, i) => ({
      level: 'error' as const,
      message: `Failure ${'x'.repeat(i)}`,
      traceId: `t${i}`,
    })),
  );
});
afterAll(() => t.close());

test.each([
  ['a trace', 'trace:t7'],
  ['two traces', 'trace:t7,t8'],
  ['a kind of error', null],
])('looking up %s reads only the matching logs', async (_name, q) => {
  const { fingerprint } = (await t.mongo.logs.findOne({ traceId: 't7' })) as LogDoc;
  const terms = parseOrThrow(q ?? `fingerprint:${fingerprint}`);
  const filter = {
    ts: { $gte: new Date(Date.now() - 60_000), $lte: new Date() },
    ...toMongoFilter(terms),
  };
  const { executionStats } = await t.mongo.logs.find(filter).explain('executionStats');
  expect(executionStats.nReturned).toBeGreaterThan(0);
  expect(executionStats.totalDocsExamined).toBe(executionStats.nReturned);
});
