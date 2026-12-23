import type { Trace } from '@logkestrel/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.ts';
import { notFound } from '../lib/errors.ts';
import { toLogEntry } from './logs.ts';

const MAX_TRACE_LOGS = 1_000;
const TraceParams = z.object({ traceId: z.string().min(1).max(100) });

export function traceRoutes({ mongo }: Deps) {
  return async (app: FastifyInstance) => {
    /** Everything one request logged, oldest first. */
    app.get('/traces/:traceId', async (request): Promise<Trace> => {
      const { traceId } = TraceParams.parse(request.params);
      const docs = await mongo.logs
        .find({ traceId }, { maxTimeMS: 15_000 })
        .sort({ ts: 1, _id: 1 })
        .limit(MAX_TRACE_LOGS + 1)
        .toArray();
      if (docs.length === 0) throw notFound('Trace');
      return {
        traceId,
        logs: docs.slice(0, MAX_TRACE_LOGS).map(toLogEntry),
        truncated: docs.length > MAX_TRACE_LOGS,
      };
    });
  };
}
