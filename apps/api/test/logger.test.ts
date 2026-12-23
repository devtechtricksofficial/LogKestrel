import { afterAll, beforeAll, expect, test } from 'vitest';
import { createLogger } from '../../../packages/logger/src/index.ts';
import type { LogDoc } from '../src/db/mongo.ts';
import { startTestApp, type TestApp } from './harness.ts';

let t: TestApp;
let url: string;
let apiKey: string;

beforeAll(async () => {
  t = await startTestApp();
  url = await t.app.listen({ port: 0, host: '127.0.0.1' });
  const admin = await t.as('admin');
  const { body: service } = await admin('POST', '/api/services', { name: 'shop' });
  apiKey = (await admin('POST', `/api/services/${service.id}/keys`, { name: 'test' })).body.secret;
});
afterAll(() => t.close());

test('logs sent with logkestrel-logger are stored once, even when an answer is lost', async () => {
  const announced: LogDoc[] = [];
  t.bus.onLogs((logs) => announced.push(...logs));
  let calls = 0;
  const logger = createLogger({
    url,
    apiKey,
    // The first request reaches the server, but the client never hears back.
    fetch: async (...args) => {
      const response = await fetch(...args);
      if (++calls === 1) throw new TypeError('connection reset');
      return response;
    },
  });
  logger
    .child({ traceId: 'trace-1' })
    .error('Charge failed', { 'order.id': 'o1', error: new Error('declined') });
  logger.info('second');
  await logger.flush();

  expect(calls).toBe(2);
  const stored = await t.mongo.logs.find().sort({ _id: 1 }).toArray();
  expect(stored.map((l) => l.message.split('\n')[0])).toEqual(['Charge failed', 'second']);
  expect(stored[0]).toMatchObject({ service: 'shop', traceId: 'trace-1', attributes: { order_id: 'o1' } });
  expect(stored[0]?.fingerprint).not.toBeNull();
  expect(announced).toHaveLength(2);
});

test('a batch that is only partly new stores and announces the new part', async () => {
  const send = (ids: string[]) =>
    t.ingest.logs(
      'partial',
      ids.map((id) => ({ id: id.repeat(24), level: 'info' as const, message: id })),
    );
  await send(['a', 'b']);
  const announced: string[] = [];
  const off = t.bus.onLogs((logs) => announced.push(...logs.map((l) => l.message)));
  await send(['b', 'c']);
  off();
  expect(announced).toEqual(['c']);
  expect(await t.mongo.logs.countDocuments({ service: 'partial' })).toBe(3);
});
