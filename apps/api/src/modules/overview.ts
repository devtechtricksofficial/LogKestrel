import type { ErrorGroup, Overview, ServiceHealth } from '@logkestrel/shared';
import type { FastifyInstance } from 'fastify';
import type { Deps } from '../app.ts';
import type { Mongo } from '../db/mongo.ts';
import { bucketExpression, bucketize, TimeRange } from '../lib/time.ts';

const isLevel = (...levels: string[]) => ({ $sum: { $cond: [{ $in: ['$level', levels] }, 1, 0] } });
const rate = (errors: number, total: number) => (total ? (errors / total) * 100 : 0);
const options = { maxTimeMS: 15_000 };

async function readOverview({ logs, metrics }: Mongo, range: TimeRange): Promise<Overview> {
  const { bucketMs, starts, index } = bucketize(range);
  const inRange = { ts: { $gte: range.from, $lt: range.to } };
  const span = range.to.getTime() - range.from.getTime();
  const before = { ts: { $gte: new Date(range.from.getTime() - span), $lt: range.from } };

  const [cells, previousRows, latencies, errorRows] = await Promise.all([
    logs
      .aggregate<{ _id: { b: number; service: string }; total: number; warn: number; error: number }>(
        [
          { $match: inRange },
          {
            $group: {
              _id: { b: bucketExpression(bucketMs), service: '$service' },
              total: { $sum: 1 },
              warn: isLevel('warn'),
              error: isLevel('error', 'fatal'),
            },
          },
        ],
        options,
      )
      .toArray(),
    logs
      .aggregate<{ logs: number; errors: number }>(
        [{ $match: before }, { $group: { _id: null, logs: { $sum: 1 }, errors: isLevel('error', 'fatal') } }],
        options,
      )
      .toArray(),
    metrics
      .aggregate<{ _id: string; latency: number }>(
        [{ $match: inRange }, { $group: { _id: '$meta.service', latency: { $avg: '$latency' } } }],
        options,
      )
      .toArray(),
    logs
      .aggregate<{ _id: string; service: string; message: string; count: number; lastSeen: Date }>(
        [
          { $match: { ...inRange, level: { $in: ['error', 'fatal'] } } },
          { $sort: { ts: -1 } },
          {
            $group: {
              _id: '$fingerprint',
              service: { $first: '$service' },
              message: { $first: '$message' },
              lastSeen: { $first: '$ts' },
              count: { $sum: 1 },
            },
          },
          { $sort: { count: -1 } },
          { $limit: 6 },
        ],
        { ...options, allowDiskUse: true },
      )
      .toArray(),
  ]);

  // One pass over the (service × bucket) cells yields the histogram, the totals and every service row,
  // so the numbers on the page can't disagree with each other.
  const buckets = starts.map((s) => ({ start: new Date(s).toISOString(), total: 0, warn: 0, error: 0 }));
  const services = new Map<string, ServiceHealth>();
  const totals = { logs: 0, errors: 0 };
  const latencyOf = new Map(latencies.map((l) => [l._id, l.latency]));
  for (const { _id, total, warn, error } of cells) {
    const i = index(Number(_id.b));
    const bucket = buckets[i];
    if (!bucket) continue;
    bucket.total += total;
    bucket.warn += warn;
    bucket.error += error;
    totals.logs += total;
    totals.errors += error;

    let health = services.get(_id.service);
    if (!health) {
      const latency = latencyOf.get(_id.service) ?? null;
      health = {
        service: _id.service,
        total: 0,
        errors: 0,
        errorRate: 0,
        latency,
        trend: starts.map(() => 0),
      };
      services.set(_id.service, health);
    }
    health.total += total;
    health.errors += error;
    health.trend[i] = error;
  }
  for (const health of services.values()) health.errorRate = rate(health.errors, health.total);

  const previous = previousRows[0] ?? { logs: 0, errors: 0 };
  return {
    totals: { ...totals, errorRate: rate(totals.errors, totals.logs) },
    previous: {
      logs: previous.logs,
      errors: previous.errors,
      errorRate: rate(previous.errors, previous.logs),
    },
    histogram: { bucketMs, buckets },
    services: [...services.values()].sort((a, b) => b.errorRate - a.errorRate),
    topErrors: errorRows.map(
      ({ _id, lastSeen, ...rest }): ErrorGroup => ({
        fingerprint: _id,
        lastSeen: lastSeen.toISOString(),
        ...rest,
      }),
    ),
  };
}

export function overviewRoutes({ mongo }: Deps) {
  return async (app: FastifyInstance) => {
    app.get('/overview', async (request) => readOverview(mongo, TimeRange.parse(request.query)));
  };
}
