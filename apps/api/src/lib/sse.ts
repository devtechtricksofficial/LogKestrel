import type { FastifyReply } from 'fastify';

const HEARTBEAT_MS = 20_000;

export interface EventStream {
  send(event: string, data: unknown): void;
  /** True while the client reads slower than we write. Callers should skip or drop. */
  readonly congested: boolean;
  onClose(callback: () => void): void;
  end(): void;
}

/** Turns a request into a Server-Sent Events stream. */
export function openEventStream(reply: FastifyReply): EventStream {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 2000\n\n');

  const closers: (() => void)[] = [];
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  // On the response, because a POST request counts as closed as soon as its body was read.
  res.on('close', () => {
    clearInterval(heartbeat);
    for (const close of closers) close();
  });
  return {
    send: (event, data) => {
      if (!res.writableEnded && !res.destroyed)
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    get congested() {
      return res.writableNeedDrain;
    },
    onClose: (callback) => void closers.push(callback),
    end: () => void res.end(),
  };
}
