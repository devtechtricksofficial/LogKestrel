import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Logger } from './logger.ts';

/** A request that passed through the middleware. */
export type LoggedRequest = IncomingMessage & { log: Logger; traceId: string };

export interface HttpLoggerOptions {
  /** Return true to leave a request out, such as health checks. */
  skip?: (request: IncomingMessage) => boolean;
}

/** Continues the caller's trace when it sends a W3C traceparent or an x-trace-id, else starts one. */
function readTraceId(request: IncomingMessage): string {
  const parent = /^[0-9a-f]{2}-([0-9a-f]{32})-/.exec(String(request.headers.traceparent ?? ''))?.[1];
  if (parent) return parent;
  const own = String(request.headers['x-trace-id'] ?? '');
  return /^[\w-]{8,100}$/.test(own) ? own : randomBytes(16).toString('hex');
}

/**
 * Express-style middleware: logs every response with its status and duration, and gives handlers a
 * `req.log` that already carries the trace id. Send `x-trace-id: req.traceId` on calls to other
 * services and the whole request shows up as one timeline.
 */
export function httpLogger(logger: Logger, { skip }: HttpLoggerOptions = {}) {
  return (request: IncomingMessage, response: ServerResponse, next: () => void): void => {
    const started = performance.now();
    const traceId = readTraceId(request);
    const log = logger.child({ traceId });
    Object.assign(request, { log, traceId });
    response.setHeader('x-trace-id', traceId);

    if (!skip?.(request)) {
      const method = request.method ?? 'GET';
      // Without the query string, which can hold tokens and personal data.
      const url = (request as { originalUrl?: string }).originalUrl ?? request.url ?? '/';
      const path = url.split('?', 1)[0] ?? '/';
      response.once('close', () => {
        const duration = Math.round(performance.now() - started);
        const fields = { method, path, status: response.statusCode, duration_ms: duration };
        if (!response.writableFinished) {
          log.warn(`${method} ${path} aborted by the client after ${duration} ms`, fields);
          return;
        }
        const level = response.statusCode >= 500 ? 'error' : response.statusCode >= 400 ? 'warn' : 'info';
        log[level](`${method} ${path} ${response.statusCode} in ${duration} ms`, fields);
      });
    }
    next();
  };
}
