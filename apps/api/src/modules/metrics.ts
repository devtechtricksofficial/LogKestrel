import { METRICS, type MetricName, type MetricSeries, type MetricsResponse } from '@logkestrel/shared';
import type { FastifyInstance } from 'fastify';
import type { Deps } from '../app.ts';
import type { Mongo } from '../db/mongo.ts';
import { bucketExpression, bucketize, TimeRange } from '../lib/time.ts';

async function readMetrics(mongo: Mongo, range: TimeRange): Promise<MetricsResponse> {
  // Samples arrive every 15 s or so; finer buckets would draw gaps that aren't there.
  const { bucketMs, starts, index } = bucketize(range, 120, 30_000);
  const rows = await mongo.metrics
    .aggregate<{ _id: { b: number; service: string } } & Record<MetricName, number>>(
      [
        { $match: { ts: { $gte: range.from, $lt: range.to } } },
        {
          $group: {
            _id: { b: bucketExpression(bucketMs), service: '$meta.service' },
            ...Object.fromEntries(METRICS.map((m) => [m, { $avg: `$${m}` }])),
          },
        },
      ],
      { maxTimeMS: 15_000 },
    )
    .toArray();

  const services = [...new Set(rows.map((r) => r._id.service))].sort();
  const metrics = Object.fromEntries(
    METRICS.map((metric) => {
      const series = new Map<string, MetricSeries>(
        services.map((service) => [service, { service, points: starts.map(() => null) }]),
      );
      for (const row of rows) {
        const points = series.get(row._id.service)?.points;
        if (points) points[index(Number(row._id.b))] = Math.round(row[metric] * 100) / 100;
      }
      return [metric, [...series.values()]];
    }),
  ) as Record<MetricName, MetricSeries[]>;
  return { bucketMs, timestamps: starts.map((s) => new Date(s).toISOString()), metrics };
}

export function metricRoutes({ mongo }: Deps) {
  return async (app: FastifyInstance) => {
    app.get('/metrics', async (request) => readMetrics(mongo, TimeRange.parse(request.query)));
  };
}
