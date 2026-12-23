import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { redact } from '../src/modules/redact.ts';
import { startTestApp, type TestApp } from './harness.ts';

/** Stands in for the Claude API: records requests and streams a scripted answer. */
let claude: Server;
let received: { model: string; messages: { content: string }[] }[] = [];
let reply: { status?: number; text?: string[]; stop?: string } = {};

let t: TestApp;
let logId: string;
let post: (id: string, body?: object) => Promise<{ status: number; text: string }>;

beforeAll(async () => {
  claude = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push(JSON.parse(body));
    if (reply.status) {
      res.writeHead(reply.status, { 'content-type': 'application/json', 'x-should-retry': 'false' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'x', message: 'no' } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (event: { type: string }) =>
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    const usage = { input_tokens: 1, output_tokens: 1 };
    const message = {
      id: 'm',
      type: 'message',
      role: 'assistant',
      model: 'x',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage,
    };
    send({ type: 'message_start', message } as { type: string });
    send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } as {
      type: string;
    });
    for (const text of reply.text ?? []) {
      send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } as {
        type: string;
      });
    }
    send({ type: 'content_block_stop', index: 0 } as { type: string });
    send({
      type: 'message_delta',
      delta: { stop_reason: reply.stop ?? 'end_turn', stop_sequence: null },
      usage,
    } as { type: string });
    send({ type: 'message_stop' });
    res.end();
  });
  await new Promise<void>((resolve) => claude.listen(0, '127.0.0.1', resolve));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(claude.address() as AddressInfo).port}`;

  t = await startTestApp({ ANTHROPIC_API_KEY: 'test', AI_DAILY_LIMIT: '4' });
  const viewer = await t.as('viewer');
  await t.ingest.logs('payments', [
    { level: 'warn', message: 'Provider slow for jane@example.com', traceId: 't1' },
    {
      level: 'error',
      message: 'Charge ord_1a2b3c failed',
      traceId: 't1',
      attributes: { api_token: 'hunter2' },
    },
    { level: 'error', message: 'Charge ord_9z8y7x failed', traceId: 't2' },
    { level: 'info', message: 'unrelated', traceId: 't3' },
  ]);
  const { body } = await viewer('GET', '/api/traces/t1');
  logId = body.logs[1].id;

  const login = await t.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email: 'viewer@test.dev', password: t.password },
  });
  const cookie = String(login.headers['set-cookie']).split(';')[0] ?? '';
  const origin = await t.app.listen({ port: 0, host: '127.0.0.1' });
  post = async (id, payload = {}) => {
    const res = await fetch(`${origin}/api/logs/${id}/explanation`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return { status: res.status, text: await res.text() };
  };
});
afterAll(async () => {
  delete process.env.ANTHROPIC_BASE_URL;
  await t.close();
  claude.close();
});
beforeEach(() => {
  received = [];
  reply = { text: ['## What ', 'happened'] };
});

test('streams an explanation built from the trace, without secrets', async () => {
  const { text } = await post(logId);
  expect(text).toContain('event: delta\ndata: {"text":"## What "}');
  expect(text).toMatch(/event: done\ndata: .*"body":"## What happened"/);

  const prompt = received[0]!.messages[0]!.content;
  expect(prompt).toContain('happened 2 times');
  expect(prompt).toContain('Provider slow for [email]');
  expect(prompt).not.toMatch(/hunter2|jane@|unrelated/);
});

test('the same kind of error reuses the saved answer instead of paying again', async () => {
  const other = await t.mongo.logs.findOne({ traceId: 't2' });
  const { text } = await post(other!._id.toHexString());
  expect(text).toContain('event: done');
  expect(received).toHaveLength(0);
});

test('failures are explained and not saved', async () => {
  reply = { status: 401 };
  expect((await post(logId, { refresh: true })).text).toContain('Check ANTHROPIC_API_KEY');
  reply = { text: ['partial'], stop: 'refusal' };
  expect((await post(logId, { refresh: true })).text).toContain('Claude declined');
  const { rows } = await t.sql.query('SELECT body FROM explanations WHERE body IS NOT NULL');
  expect(rows).toEqual([{ body: '## What happened' }]);
});

test('stops at the daily limit', async () => {
  expect((await post(logId, { refresh: true })).status).toBe(200);
  const over = await post(logId, { refresh: true });
  expect(over.status).toBe(429);
  expect(over.text).toContain('limit of 4 explanations');
});

test('only errors can be explained, and unknown ids are 404', async () => {
  const info = await t.mongo.logs.findOne({ level: 'info' });
  expect((await post(info!._id.toHexString())).status).toBe(400);
  expect((await post('f'.repeat(24))).status).toBe(404);
});

test('traces come back oldest first, or 404', async () => {
  const viewer = await t.as('viewer');
  const { body } = await viewer('GET', '/api/traces/t1');
  expect(body.logs.map((l: { level: string }) => l.level)).toEqual(['warn', 'error']);
  expect(body.truncated).toBe(false);
  expect((await viewer('GET', '/api/traces/nope')).status).toBe(404);
});

test('redaction masks secrets and leaves ordinary log text alone', () => {
  expect(redact('login password=hunter2; ok')).toBe('login password=[redacted]; ok');
  expect(redact('GET with Bearer abcdefgh12345')).toBe('GET with Bearer [redacted]');
  expect(redact('postgres://app:s3cret@db:5432/x')).toBe('postgres://app:[redacted]@db:5432/x');
  expect(redact('card 4242 4242 4242 4242 declined')).toBe('card [card number] declined');
  const plain = 'Charge for ord_1a98142d failed: card provider timed out after 10000 ms';
  expect(redact(plain)).toBe(plain);
});
