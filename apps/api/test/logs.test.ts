import type { LogInput } from '@logkestrel/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { hashToken } from '../src/lib/security.ts';
import { parseOrThrow, toMongoFilter, toPredicate } from '../src/modules/log-filter.ts';
import { startTestApp, type TestApp } from './harness.ts';

let t: TestApp;
// biome-ignore lint/suspicious/noExplicitAny: assertions check the shape
let get: (path: string) => Promise<{ status: number; body: any }>;
const now = Date.now();
const range = `from=${new Date(now - 3_600_000).toISOString()}&to=${new Date(now + 60_000).toISOString()}`;
const at = (secondsAgo: number) => new Date(now - secondsAgo * 1_000).toISOString();

const LOGS: LogInput[] = [
  {
    level: 'info',
    message: 'Order created',
    host: 'web-1',
    timestamp: at(50),
    traceId: 't1',
    attributes: { status: 201 },
  },
  {
    level: 'warn',
    message: 'Card DECLINED (50% off)',
    host: 'web-2',
    timestamp: at(40),
    attributes: { status: '402' },
  },
  {
    level: 'error',
    message: 'Timeout after 100 ms',
    host: 'web-1',
    timestamp: at(30),
    traceId: 't1',
    attributes: { status: 504, retry: true },
  },
  { level: 'fatal', message: 'Out of memory', host: 'web-2', timestamp: at(20) },
  { level: 'debug', message: 'cache.hit', host: 'web-1', timestamp: at(10), attributes: { status: null } },
];

beforeAll(async () => {
  t = await startTestApp();
  const call = await t.as('viewer');
  get = (path) => call('GET', path);
  await t.ingest.logs('shop', LOGS);
});
afterAll(() => t.close());

test.each([
  ['', 5],
  ['level:error,fatal', 2],
  ['level:>=warn', 3],
  ['-level:debug', 4],
  ['declined', 1],
  ['"50% off"', 1],
  ['cache.hit', 1],
  ['cacheXhit', 0],
  ['.*', 0],
  ['@status:402', 1],
  ['@status:504', 1],
  ['@retry:true', 1],
  ['@status:null', 2],
  ['-@status:504', 4],
  ['host:web-1 trace:t1', 2],
  ['service:other', 0],
])('query %j finds %i logs, in storage and in live tail alike', async (q, expected) => {
  const terms = parseOrThrow(q);
  const stored = await t.mongo.logs.find().toArray();
  expect(await t.mongo.logs.countDocuments(toMongoFilter(terms))).toBe(expected);
  expect(stored.filter(toPredicate(terms))).toHaveLength(expected);
});

test('pages newest first without gaps or repeats, even when timestamps tie', async () => {
  const tied = Array.from({ length: 25 }, (_, i) => ({
    level: 'info' as const,
    message: `tied ${i}`,
    timestamp: at(100),
  }));
  await t.ingest.logs('paging', tied);
  const seen: string[] = [];
  let cursor = '';
  do {
    const { body } = await get(
      `/api/logs?q=service:paging&limit=10&${range}${cursor && `&cursor=${cursor}`}`,
    );
    seen.push(...body.items.map((l: { message: string }) => l.message));
    cursor = body.nextCursor;
  } while (cursor);
  expect(seen).toHaveLength(25);
  expect(new Set(seen).size).toBe(25);
});

test('histogram, facets and overview agree on the totals', async () => {
  const [histogram, facets, overview] = await Promise.all([
    get(`/api/logs/histogram?${range}`),
    get(`/api/logs/facets?${range}`),
    get(`/api/overview?${range}`),
  ]);
  const sum = histogram.body.buckets.reduce((n: number, b: { total: number }) => n + b.total, 0);
  expect(sum).toBe(facets.body.total);
  expect(overview.body.totals).toMatchObject({ logs: sum, errors: 2 });
  expect(overview.body.topErrors).toHaveLength(2);
});

test('a facet ignores its own filter but respects the others', async () => {
  const { body } = await get(`/api/logs/facets?q=service:shop level:error&${range}`);
  expect(body.total).toBe(1);
  expect(body.level).toHaveLength(5);
  expect(body.service).toEqual([{ value: 'shop', count: 1 }]);
});

test('explains bad queries and ranges', async () => {
  const bad = await get(`/api/logs?q=level:eror&${range}`);
  expect(bad.status).toBe(400);
  expect(bad.body.error.message).toContain('Unknown level "eror"');
  expect((await get(`/api/logs?from=${at(0)}&to=${at(60)}`)).status).toBe(400);
  expect((await get(`/api/logs?cursor=nope&${range}`)).status).toBe(400);
});

test('ingestion takes the service from the key, and stops when the key is unknown', async () => {
  const secret = 'lk_test-secret';
  await t.sql.query("INSERT INTO services (name) VALUES ('billing')");
  await t.sql.query(
    "INSERT INTO api_keys (service_id, name, prefix, key_hash) SELECT id, 'ci', 'lk_test', $1 FROM services",
    [hashToken(secret)],
  );
  const send = (key: string, payload: object) =>
    t.app.inject({ method: 'POST', url: '/v1/logs', headers: { authorization: `Bearer ${key}` }, payload });

  const ok = await send(secret, { logs: [{ level: 'info', message: 'hello', service: 'spoofed' }] });
  expect(ok.statusCode).toBe(202);
  expect((await get(`/api/logs?q=hello&${range}`)).body.items[0].service).toBe('billing');

  expect((await send('lk_wrong', { logs: [{ level: 'info', message: 'x' }] })).statusCode).toBe(401);
  expect((await send(secret, { logs: [{ level: 'loud', message: 'x' }] })).statusCode).toBe(400);
  expect(
    (await send(secret, { logs: [{ level: 'info', message: 'x', attributes: { $where: '1' } }] })).statusCode,
  ).toBe(400);
  const future = new Date(now + 3_600_000).toISOString();
  expect(
    (await send(secret, { logs: [{ level: 'info', message: 'x', timestamp: future }] })).statusCode,
  ).toBe(400);
});

test('live tail streams only matching logs', async () => {
  const origin = await t.app.listen({ port: 0, host: '127.0.0.1' });
  const login = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'viewer@test.dev', password: t.password }),
  });
  const abort = new AbortController();
  const response = await fetch(`${origin}/api/logs/stream?q=level:error`, {
    headers: { cookie: login.headers.get('set-cookie')?.split(';')[0] ?? '' },
    signal: abort.signal,
  });
  await t.ingest.logs('shop', [
    { level: 'info', message: 'quiet' },
    { level: 'error', message: 'loud' },
  ]);

  let text = '';
  for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
    text += chunk;
    if (text.includes('event: logs')) break;
  }
  abort.abort();
  expect(text).toContain('loud');
  expect(text).not.toContain('quiet');
});
