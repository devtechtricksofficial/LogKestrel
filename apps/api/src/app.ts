import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import serveStatic from '@fastify/static';
import type { ApiError } from '@logkestrel/shared';
import Fastify, { type FastifyError } from 'fastify';
import { ZodError } from 'zod';
import type { Config } from './config.ts';
import type { Mongo } from './db/mongo.ts';
import type { Sql } from './db/postgres.ts';
import { HttpError, notFound } from './lib/errors.ts';
import { EventBus } from './lib/events.ts';
import { AlertEngine } from './modules/alert-engine.ts';
import { alertRoutes } from './modules/alerts.ts';
import { loginRoutes, requireSession, sessionRoutes } from './modules/auth.ts';
import { DemoSimulator, demoRoutes } from './modules/demo.ts';
import { explainRoutes } from './modules/explain.ts';
import { IngestService, ingestRoutes } from './modules/ingest.ts';
import { logRoutes } from './modules/logs.ts';
import { metricRoutes } from './modules/metrics.ts';
import { overviewRoutes } from './modules/overview.ts';
import { serviceRoutes } from './modules/services.ts';
import { traceRoutes } from './modules/traces.ts';

export interface Deps {
  config: Config;
  sql: Sql;
  mongo: Mongo;
  bus: EventBus;
  ingest: IngestService;
  alerts: AlertEngine;
  demo: DemoSimulator;
}

const WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url));

/** Wires everything together without starting timers or listening, so tests can drive it directly. */
export async function buildApp({ config, sql, mongo }: Pick<Deps, 'config' | 'sql' | 'mongo'>) {
  const app = Fastify({
    logger: {
      level: config.NODE_ENV === 'test' ? 'silent' : config.NODE_ENV === 'production' ? 'info' : 'warn',
    },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 5 * 1024 * 1024,
    // Live streams stay open indefinitely; don't let them hold up shutdown.
    forceCloseConnections: true,
  });

  const bus = new EventBus();
  const ingest = new IngestService(mongo, bus);
  const alerts = new AlertEngine({ sql, mongo, bus, log: app.log, webhookUrl: config.ALERT_WEBHOOK_URL });
  const demo = new DemoSimulator(ingest, app.log);
  const deps: Deps = { config, sql, mongo, bus, ingest, alerts, demo };

  app.setErrorHandler((error: FastifyError | HttpError | ZodError, request, reply) => {
    const send = (status: number, body: ApiError['error']) => reply.code(status).send({ error: body });
    if (error instanceof ZodError) {
      const fields = Object.fromEntries(error.issues.map((i) => [i.path.join('.'), i.message]));
      return send(400, {
        code: 'invalid_input',
        message: error.issues[0]?.message ?? 'Invalid input',
        fields,
      });
    }
    if (error instanceof HttpError) return send(error.status, { code: error.code, message: error.message });
    if ('statusCode' in error && error.statusCode && error.statusCode < 500) {
      return send(error.statusCode, { code: error.code ?? 'bad_request', message: error.message });
    }
    request.log.error(error);
    return send(500, { code: 'internal', message: 'Something went wrong on our side. Try again' });
  });

  await app.register(helmet, {
    contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': null } },
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  app.decorateRequest('user', null);

  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async () => {
    await Promise.all([sql.query('SELECT 1'), mongo.db.command({ ping: 1 })]);
    return { status: 'ready' };
  });

  await app.register(ingestRoutes(deps), { prefix: '/v1' });
  await app.register(loginRoutes(deps), { prefix: '/api' });
  await app.register(
    async (api) => {
      api.addHook('onRequest', requireSession(sql));
      for (const routes of [
        sessionRoutes,
        overviewRoutes,
        logRoutes,
        traceRoutes,
        explainRoutes,
        metricRoutes,
        alertRoutes,
        serviceRoutes,
        demoRoutes,
      ]) {
        await api.register(routes(deps));
      }
    },
    { prefix: '/api' },
  );

  // In production the API serves the built web app, so there is one origin and no CORS to configure.
  const hasWeb = existsSync(WEB_DIST);
  if (hasWeb) await app.register(serveStatic, { root: WEB_DIST });
  app.setNotFoundHandler((request, reply) => {
    const isPage = request.method === 'GET' && !/^\/(api|v1|assets)\//.test(request.url);
    if (hasWeb && isPage) return reply.sendFile('index.html');
    throw notFound('Route');
  });

  return { app, ...deps };
}
