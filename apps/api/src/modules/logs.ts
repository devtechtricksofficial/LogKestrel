import type {
  Facets,
  FacetValue,
  Histogram,
  LiveBatch,
  LogEntry,
  LogPage,
  QueryTerm,
} from '@tailboard/shared';
import type { FastifyInstance } from 'fastify';
import { type Filter, ObjectId } from 'mongodb';
import { z } from 'zod';
import type { Deps } from '../app.ts';
import type { LogDoc, Mongo } from '../db/mongo.ts';
import { badRequest } from '../lib/errors.ts';
import { openEventStream } from '../lib/sse.ts';
import { bucketExpression, bucketize, TimeRange } from '../lib/time.ts';
import { parseOrThrow, toMongoFilter, toPredicate } from './log-filter.ts';

const QUERY_TIMEOUT = { maxTimeMS: 15_000 };
const FLUSH_MS = 400;
const MAX_PER_FLUSH = 100;

const Search = z.object({ q: z.string().max(500).default('') });
const Paging = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export function toLogEntry({ _id, ts, ...rest }: LogDoc): LogEntry {
  return { id: _id.toHexString(), timestamp: ts.toISOString(), ...rest };
}

const encodeCursor = (doc: LogDoc) =>
  Buffer.from(`${doc.ts.getTime()}_${doc._id.toHexString()}`).toString('base64url');

function decodeCursor(cursor: string) {
  const match = /^(\d+)_([0-9a-f]{24})$/.exec(Buffer.from(cursor, 'base64url').toString());
  if (!match) throw badRequest('Invalid cursor');
  return { ts: new Date(Number(match[1])), id: new ObjectId(match[2]) };
}

function buildFilter(q: string, range: TimeRange): Filter<LogDoc> {
  return { $and: [{ ts: { $gte: range.from, $lt: range.to } }, toMongoFilter(parseOrThrow(q))] };
}

/** Keyset pagination: stays fast on page 500 and doesn't shift when new logs arrive. */
export async function searchLogs(
  mongo: Mongo,
  q: string,
  range: TimeRange,
  { cursor, limit }: z.infer<typeof Paging>,
): Promise<LogPage> {
  const filter = buildFilter(q, range);
  if (cursor) {
    const { ts, id } = decodeCursor(cursor);
    filter.$and?.push({ $or: [{ ts: { $lt: ts } }, { ts, _id: { $lt: id } }] });
  }
  const docs = await mongo.logs
    .find(filter, QUERY_TIMEOUT)
    .sort({ ts: -1, _id: -1 })
    .limit(limit + 1)
    .toArray();
  const page = docs.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(toLogEntry),
    nextCursor: docs.length > limit && last ? encodeCursor(last) : null,
  };
}

export async function logHistogram(mongo: Mongo, q: string, range: TimeRange): Promise<Histogram> {
  const { bucketMs, starts, index } = bucketize(range);
  const buckets = starts.map((s) => ({ start: new Date(s).toISOString(), total: 0, warn: 0, error: 0 }));
  const rows = mongo.logs.aggregate<{ _id: { b: number; level: string }; n: number }>(
    [
      { $match: buildFilter(q, range) },
      { $group: { _id: { b: bucketExpression(bucketMs), level: '$level' }, n: { $sum: 1 } } },
    ],
    QUERY_TIMEOUT,
  );
  for await (const { _id, n } of rows) {
    const bucket = buckets[index(Number(_id.b))];
    if (!bucket) continue;
    bucket.total += n;
    if (_id.level === 'warn') bucket.warn += n;
    if (_id.level === 'error' || _id.level === 'fatal') bucket.error += n;
  }
  return { bucketMs, buckets };
}

/**
 * Counts per value, for the filter panel. Each field ignores its own filter, so after picking
 * "error" you still see how many warnings there are and can add them.
 */
async function logFacets(mongo: Mongo, q: string, range: TimeRange): Promise<Facets> {
  const terms = parseOrThrow(q);
  const time = { ts: { $gte: range.from, $lt: range.to } };
  const isOwn = (field: string) => (t: QueryTerm) => t.type === 'field' && t.field === field && !t.negate;

  const count = (field: 'level' | 'service' | 'host') =>
    mongo.logs
      .aggregate<FacetValue>(
        [
          { $match: { $and: [time, toMongoFilter(terms.filter((t) => !isOwn(field)(t)))] } },
          { $group: { _id: `$${field}`, count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 50 },
          { $project: { _id: 0, value: '$_id', count: 1 } },
        ],
        QUERY_TIMEOUT,
      )
      .toArray();

  const [total, level, service, host] = await Promise.all([
    mongo.logs.countDocuments({ $and: [time, toMongoFilter(terms)] }, QUERY_TIMEOUT),
    count('level'),
    count('service'),
    count('host'),
  ]);
  return { total, level, service, host };
}

export function logRoutes({ mongo, bus }: Deps) {
  return async (app: FastifyInstance) => {
    app.get('/logs', async (request) =>
      searchLogs(
        mongo,
        Search.parse(request.query).q,
        TimeRange.parse(request.query),
        Paging.parse(request.query),
      ),
    );
    app.get('/logs/histogram', async (request) =>
      logHistogram(mongo, Search.parse(request.query).q, TimeRange.parse(request.query)),
    );
    app.get('/logs/facets', async (request) =>
      logFacets(mongo, Search.parse(request.query).q, TimeRange.parse(request.query)),
    );

    app.get('/logs/stream', async (request, reply) => {
      const matches = toPredicate(parseOrThrow(Search.parse(request.query).q));
      const stream = openEventStream(request, reply);
      let pending: LogDoc[] = [];
      let dropped = 0;

      const unsubscribe = bus.onLogs((logs) => {
        for (const log of logs) if (matches(log)) pending.push(log);
        // Keep the newest and count the rest, so a burst can't exhaust memory or freeze the browser.
        if (pending.length > MAX_PER_FLUSH) {
          dropped += pending.length - MAX_PER_FLUSH;
          pending = pending.slice(-MAX_PER_FLUSH);
        }
      });
      const flush = setInterval(() => {
        if (pending.length === 0 || stream.congested) return;
        stream.send('logs', { items: pending.map(toLogEntry), dropped } satisfies LiveBatch);
        pending = [];
        dropped = 0;
      }, FLUSH_MS);
      stream.onClose(() => {
        unsubscribe();
        clearInterval(flush);
      });
    });
  };
}
