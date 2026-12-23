import { IngestLogsBody, IngestMetricsBody, type LogInput, type MetricSample } from '@logkestrel/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { MongoBulkWriteError, ObjectId, type WriteError } from 'mongodb';
import type { Deps } from '../app.ts';
import type { LogDoc, Mongo } from '../db/mongo.ts';
import type { Sql } from '../db/postgres.ts';
import { badRequest, HttpError } from '../lib/errors.ts';
import type { EventBus } from '../lib/events.ts';
import { hashToken } from '../lib/security.ts';
import { fingerprint } from './fingerprint.ts';

const MAX_CLOCK_SKEW_MS = 5 * 60_000;

function resolveTimestamp(value: string | undefined, now: Date): Date {
  if (!value) return now;
  const ts = new Date(value);
  if (ts.getTime() - now.getTime() > MAX_CLOCK_SKEW_MS) {
    throw badRequest(`Timestamp ${value} is in the future. Check the sender's clock`);
  }
  return ts;
}

export function toLogDoc(service: string, input: LogInput, now = new Date()): LogDoc {
  return {
    _id: new ObjectId(input.id),
    ts: resolveTimestamp(input.timestamp, now),
    level: input.level,
    service,
    host: input.host ?? 'unknown',
    message: input.message,
    traceId: input.traceId ?? null,
    fingerprint:
      input.level === 'error' || input.level === 'fatal' ? fingerprint(service, input.message) : null,
    attributes: input.attributes ?? {},
  };
}

const DUPLICATE_KEY = 11000;

/** Positions of already stored documents, or null if anything else went wrong. */
function duplicateIndexes(error: unknown): Set<number> | null {
  if (!(error instanceof MongoBulkWriteError)) return null;
  const failures = [error.writeErrors].flat() as WriteError[];
  const onlyDuplicates = failures.length > 0 && failures.every((f) => f.code === DUPLICATE_KEY);
  return onlyDuplicates ? new Set(failures.map((f) => f.index)) : null;
}

export class IngestService {
  readonly #mongo: Mongo;
  readonly #bus: EventBus;

  constructor(mongo: Mongo, bus: EventBus) {
    this.#mongo = mongo;
    this.#bus = bus;
  }

  /** Stores first, then announces: a 202 means the logs are saved, and live tail never shows a phantom. */
  async logs(service: string, inputs: LogInput[]): Promise<void> {
    const now = new Date();
    const docs = inputs.map((input) => toLogDoc(service, input, now));
    let stored = docs;
    try {
      await this.#mongo.logs.insertMany(docs, { ordered: false });
    } catch (error) {
      // A sender that never saw our answer retries. Logs we already have are a success, not an error.
      const repeated = duplicateIndexes(error);
      if (!repeated) throw error;
      stored = docs.filter((_, i) => !repeated.has(i));
    }
    if (stored.length) this.#bus.publishLogs(stored);
  }

  async metrics(service: string, samples: MetricSample[]): Promise<void> {
    const now = new Date();
    await this.#mongo.metrics.insertMany(
      samples.map(({ timestamp, host, ...values }) => ({
        ts: resolveTimestamp(timestamp, now),
        meta: { service, host },
        ...values,
      })),
      { ordered: false },
    );
  }
}

/** Maps an API key to its service name. Short-lived cache: revoking takes effect within 15 seconds. */
function keyResolver(sql: Sql) {
  const cache = new Map<string, { service: string; expires: number }>();
  return async (request: FastifyRequest): Promise<string> => {
    const key = /^Bearer (lk_\S+)$/.exec(request.headers.authorization ?? '')?.[1];
    if (!key) throw new HttpError(401, 'missing_api_key', 'Send an API key as "Authorization: Bearer lk_…"');
    const hash = hashToken(key);
    const hit = cache.get(hash);
    if (hit && hit.expires > Date.now()) return hit.service;

    const { rows } = await sql.query<{ name: string }>(
      `UPDATE api_keys k SET last_used_at = now() FROM services s
        WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND s.id = k.service_id RETURNING s.name`,
      [hash],
    );
    const service = rows[0]?.name;
    if (!service) {
      cache.delete(hash);
      throw new HttpError(401, 'invalid_api_key', 'This API key is unknown or has been revoked');
    }
    cache.set(hash, { service, expires: Date.now() + 15_000 });
    return service;
  };
}

export function ingestRoutes({ sql, ingest }: Deps) {
  const resolveService = keyResolver(sql);
  return async (app: FastifyInstance) => {
    app.post('/logs', async (request, reply) => {
      const service = await resolveService(request);
      const { logs } = IngestLogsBody.parse(request.body);
      await ingest.logs(service, logs);
      return reply.code(202).send({ accepted: logs.length });
    });

    app.post('/metrics', async (request, reply) => {
      const service = await resolveService(request);
      const { samples } = IngestMetricsBody.parse(request.body);
      await ingest.metrics(service, samples);
      return reply.code(202).send({ accepted: samples.length });
    });
  };
}
