import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { createLogger, httpLogger, type LoggedRequest, type LoggerOptions } from '../src/index.ts';

interface Sent {
  id: string;
  level: string;
  message: string;
  traceId?: string;
  attributes: Record<string, unknown>;
}

/** A logger whose server answers with the given statuses in turn, then 202. */
function setup(statuses: (number | 'offline')[] = [], options: Partial<LoggerOptions> = {}) {
  const requests: Sent[][] = [];
  const errors: string[] = [];
  const logger = createLogger({
    url: 'http://logkestrel.test/',
    apiKey: 'lk_x',
    onError: (e) => errors.push(e.message),
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)).logs);
      const status = statuses.shift() ?? 202;
      if (status === 'offline') throw new TypeError('fetch failed');
      return new Response('{}', { status });
    },
    ...options,
  });
  return { logger, requests, errors };
}
afterEach(() => {
  vi.useRealTimers();
});

test('sends one batch after the flush interval, in order', async () => {
  vi.useFakeTimers();
  const { logger, requests } = setup();
  logger.info('one');
  logger.warn('two', { orderId: 7 });
  expect(requests).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject([
    { level: 'info', message: 'one' },
    { level: 'warn', message: 'two', attributes: { orderId: 7 } },
  ]);
  expect(requests[0]![0]!.id < requests[0]![1]!.id).toBe(true);
});

test('splits large queues into batches', async () => {
  const { logger, requests } = setup([], { maxBatch: 2 });
  for (let i = 0; i < 5; i++) logger.info(`${i}`);
  await logger.flush();
  expect(requests.map((r) => r.length)).toEqual([2, 2, 1]);
});

test('retries outages with the same ids, so the server can drop duplicates', async () => {
  vi.useFakeTimers();
  const { logger, requests, errors } = setup(['offline', 503, 429]);
  logger.error('boom');
  const done = logger.flush();
  await vi.runAllTimersAsync();
  await done;
  expect(requests).toHaveLength(4);
  expect(new Set(requests.map((r) => r[0]!.id)).size).toBe(1);
  expect(errors).toEqual([]);
});

test('does not retry a refused request, and carries on afterwards', async () => {
  const { logger, requests, errors } = setup([401]);
  logger.info('lost');
  await logger.flush();
  expect(requests).toHaveLength(1);
  expect(errors[0]).toContain('Lost 1 logs: LogKestrel answered 401');
  logger.info('kept');
  await logger.flush();
  expect(requests[1]?.[0]?.message).toBe('kept');
});

test('keeps the newest logs when the queue overflows, and says so', async () => {
  const { logger, requests, errors } = setup([], { maxQueue: 2 });
  for (const m of ['a', 'b', 'c']) logger.info(m);
  await logger.flush();
  expect(requests[0]?.map((l) => l.message)).toEqual(['b', 'c']);
  expect(errors).toEqual(['Dropped 1 oldest logs because the queue was full']);
});

test('survives values the API would refuse', async () => {
  const { logger, requests, errors } = setup();
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  logger.info('', {
    'user.id': 1,
    '1st': true,
    nested: { a: [1] },
    when: new Date(0),
    big: 10n,
    nan: Number.NaN,
    skip: undefined,
    circular,
  });
  logger.info('x', {
    get bad() {
      throw new Error('getter');
    },
  });
  logger.info('y'.repeat(9_000));
  await logger.flush();
  const [first, second] = requests[0]!;
  expect(first).toMatchObject({
    message: '(empty message)',
    attributes: {
      user_id: 1,
      _1st: true,
      nested: '{"a":[1]}',
      when: '1970-01-01T00:00:00.000Z',
      big: '10',
      nan: 'NaN',
      circular: '[unserializable]',
    },
  });
  expect(second?.message).toHaveLength(8_000);
  expect(errors).toEqual([]);
});

test('errors keep their stack, children keep their fields, levels filter', async () => {
  const { logger, requests } = setup([], { level: 'info' });
  const child = logger.child({ traceId: 't-1', region: 'eu' });
  child.debug('hidden');
  child.error('Charge failed', { error: new RangeError('too big') });
  await logger.flush();
  const [log] = requests[0]!;
  expect(requests[0]).toHaveLength(1);
  expect(log).toMatchObject({ traceId: 't-1', attributes: { region: 'eu', error: 'RangeError: too big' } });
  expect(log?.message).toMatch(/^Charge failed\nRangeError: too big\n\s+at /);
});

test('explains a missing url or key at start-up', () => {
  expect(() => createLogger({ url: 'logs', apiKey: 'x' })).toThrow('must be a full URL');
  expect(() => createLogger({ url: 'http://a.test', apiKey: '' })).toThrow('"apiKey" is missing');
});

test('the HTTP middleware logs responses and shares one trace id', async () => {
  const { logger, requests } = setup();
  const middleware = httpLogger(logger, { skip: (r) => r.url === '/health' });
  const server = createServer((req, res) =>
    middleware(req, res, () => {
      (req as LoggedRequest).log.info('working');
      res.statusCode = req.url?.startsWith('/bad') ? 500 : 200;
      res.end();
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const traceId = 'a'.repeat(32);
  const res = await fetch(`${base}/bad?token=secret`, {
    headers: { traceparent: `00-${traceId}-b7ad6b71-01` },
  });
  await fetch(`${base}/health`);
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await logger.flush();

  const logs = requests.flat();
  expect(res.headers.get('x-trace-id')).toBe(traceId);
  expect(logs).toHaveLength(3);
  expect(logs.slice(0, 2).every((l) => l.traceId === traceId)).toBe(true);
  expect(logs[1]).toMatchObject({ level: 'error', attributes: { path: '/bad', status: 500 } });
  expect(JSON.stringify(logs)).not.toContain('secret');
});
