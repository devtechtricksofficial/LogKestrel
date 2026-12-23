import type { AlertRuleInput, IncidentEvent } from '@logkestrel/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startTestApp, type TestApp } from './harness.ts';

let t: TestApp;
let admin: Awaited<ReturnType<TestApp['as']>>;
let viewer: Awaited<ReturnType<TestApp['as']>>;

const rule = (over: Partial<AlertRuleInput> = {}): AlertRuleInput => ({
  name: 'Too many errors',
  severity: 'critical',
  enabled: true,
  condition: { kind: 'log_count', query: 'level:error service:shop', threshold: 2, windowMinutes: 5 },
  ...over,
});
const errors = (n: number, service = 'shop') =>
  t.ingest.logs(
    service,
    Array.from({ length: n }, () => ({ level: 'error' as const, message: 'boom' })),
  );

beforeAll(async () => {
  t = await startTestApp();
  admin = await t.as('admin');
  viewer = await t.as('viewer');
});
afterAll(() => t.close());

test('opens one incident, tracks its peak, and resolves it on recovery', async () => {
  const events: IncidentEvent[] = [];
  const off = t.bus.onIncident((e) => events.push(e));
  const { body: created } = await admin('POST', '/api/alerts/rules', rule());

  await errors(2);
  await t.alerts.tick();
  expect(events).toHaveLength(0); // the threshold itself is still fine

  await errors(1);
  await Promise.all([t.alerts.tick(), t.alerts.tick()]); // as if two instances evaluated at once
  await errors(4);
  await t.alerts.tick();
  let { body: incidents } = await viewer('GET', '/api/alerts/incidents');
  expect(incidents).toHaveLength(1);
  expect(incidents[0]).toMatchObject({ status: 'open', value: 7, peakValue: 7, ruleName: 'Too many errors' });

  const ack = await admin('POST', `/api/alerts/incidents/${incidents[0].id}/acknowledge`);
  expect(ack.body).toMatchObject({ status: 'acknowledged', acknowledgedBy: 'admin' });

  await t.mongo.logs.deleteMany({});
  await t.alerts.tick();
  ({ body: incidents } = await viewer('GET', '/api/alerts/incidents'));
  expect(incidents[0]).toMatchObject({ status: 'resolved', value: 0, peakValue: 7 });
  expect(events.map((e) => e.type)).toEqual(['opened', 'acknowledged', 'resolved']);

  off();
  await admin('DELETE', `/api/alerts/rules/${created.id}`);
});

test('disabling a rule closes its incident', async () => {
  const { body } = await admin('POST', '/api/alerts/rules', rule({ name: 'pause me' }));
  await errors(3);
  await t.alerts.tick();
  expect((await viewer('GET', '/api/alerts/rules')).body[0].firing).toBe(true);
  const paused = await admin(
    'PUT',
    `/api/alerts/rules/${body.id}`,
    rule({ name: 'pause me', enabled: false }),
  );
  expect(paused.body).toMatchObject({ enabled: false, firing: false });
  await admin('DELETE', `/api/alerts/rules/${body.id}`);
});

test('error rate needs a minimum volume before it means anything', async () => {
  const condition = { kind: 'error_rate', service: 'tiny', threshold: 10, windowMinutes: 5 };
  await errors(3, 'tiny');
  expect((await viewer('POST', '/api/alerts/preview', condition)).body.value).toBeNull();
  await t.ingest.logs(
    'tiny',
    Array.from({ length: 27 }, () => ({ level: 'info' as const, message: 'ok' })),
  );
  expect((await viewer('POST', '/api/alerts/preview', condition)).body.value).toBe(10);
});

test('metric conditions average over the window', async () => {
  const base = { cpu: 50, memory: 10, throughput: 1 };
  await t.ingest.metrics('shop', [
    { host: 'a', latency: 100, ...base },
    { host: 'b', latency: 300, ...base },
  ]);
  const condition = { kind: 'metric', metric: 'latency', service: 'shop', threshold: 1, windowMinutes: 5 };
  expect((await viewer('POST', '/api/alerts/preview', condition)).body.value).toBe(200);
});

test('rejects rules whose query has a mistake', async () => {
  const bad = rule({ condition: { kind: 'log_count', query: 'level:eror', threshold: 1, windowMinutes: 5 } });
  expect((await admin('POST', '/api/alerts/rules', bad)).status).toBe(400);
});

test('viewers can look but not change anything; strangers can do neither', async () => {
  expect((await viewer('GET', '/api/alerts/rules')).status).toBe(200);
  expect((await viewer('POST', '/api/alerts/rules', rule())).status).toBe(403);
  expect((await viewer('POST', '/api/services', { name: 'nope' })).status).toBe(403);
  expect((await t.app.inject('/api/alerts/rules')).statusCode).toBe(401);
  expect((await t.app.inject('/api/logs/stream')).statusCode).toBe(401);
});

test('keys work until revoked, and logging out ends the session', async () => {
  const { body: service } = await admin('POST', '/api/services', { name: 'fresh' });
  expect((await admin('POST', '/api/services', { name: 'fresh' })).status).toBe(409);
  const { body: key } = await admin('POST', `/api/services/${service.id}/keys`, { name: 'prod' });
  await admin('DELETE', `/api/keys/${key.id}`);
  const send = await t.app.inject({
    method: 'POST',
    url: '/v1/logs',
    headers: { authorization: `Bearer ${key.secret}` },
    payload: { logs: [{ level: 'info', message: 'x' }] },
  });
  expect(send.statusCode).toBe(401);

  const temp = await t.as('viewer');
  await temp('POST', '/api/auth/logout');
  expect((await temp('GET', '/api/auth/me')).status).toBe(401);
});
