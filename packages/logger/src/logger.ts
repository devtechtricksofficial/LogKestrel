import { hostname } from 'node:os';
import { createId } from './id.ts';
import { MAX_MESSAGE, toAttributes, truncate } from './sanitize.ts';
import { Transport } from './transport.ts';

const LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'] as const;
export type Level = (typeof LEVELS)[number];

/** `traceId` links the logs of one request. Everything else becomes a searchable attribute. */
export type Fields = Record<string, unknown> & { traceId?: string };

export interface LoggerOptions {
  /** Where LogKestrel runs, such as https://logs.example.com */
  url: string;
  /** A key from the Services page. It also decides which service the logs belong to. */
  apiKey: string;
  /** Leave out anything below this level. Default: "debug", which sends everything. */
  level?: Level;
  /** Default: the machine's hostname. */
  host?: string;
  /** Also print to the console, useful in development. Default: false. */
  console?: boolean;
  /** Default: 1000 ms. */
  flushIntervalMs?: number;
  /** Logs per request, 1000 at most. Default: 200. */
  maxBatch?: number;
  /** Logs kept in memory while LogKestrel is unreachable. Beyond it the oldest go first. Default: 10000. */
  maxQueue?: number;
  /** Default: 5, about 15 seconds of trying. */
  maxRetries?: number;
  /** Per request. Default: 10000 ms. */
  timeoutMs?: number;
  /** Called when logs are lost. Default: a warning on the console. */
  onError?: (error: Error) => void;
  /** Replaces the global fetch, for tests and proxies. */
  fetch?: typeof fetch;
}

type LogMethod = (message: string | Error, fields?: Fields) => void;

export interface Logger extends Record<Level, LogMethod> {
  /** A logger that adds these fields to every line. */
  child(fields: Fields): Logger;
  /** Sends everything queued so far. Never rejects; lost logs are reported to `onError`. */
  flush(): Promise<void>;
}

const CONSOLE = { debug: 'debug', info: 'info', warn: 'warn', error: 'error', fatal: 'error' } as const;

const describe = (error: Error) => error.stack ?? `${error.name}: ${error.message}`;

export function createLogger(options: LoggerOptions): Logger {
  if (!options.url || !URL.canParse(options.url)) {
    throw new TypeError('logkestrel-logger: "url" must be a full URL, such as https://logs.example.com');
  }
  if (!options.apiKey) throw new TypeError('logkestrel-logger: "apiKey" is missing');

  const minimum = LEVELS.indexOf(options.level ?? 'debug');
  const host = truncate(options.host || hostname() || 'unknown', 200);
  const transport = new Transport({
    url: options.url,
    apiKey: options.apiKey,
    flushIntervalMs: options.flushIntervalMs ?? 1_000,
    maxBatch: Math.min(1_000, Math.max(1, options.maxBatch ?? 200)),
    maxQueue: Math.max(1, options.maxQueue ?? 10_000),
    maxRetries: options.maxRetries ?? 5,
    timeoutMs: options.timeoutMs ?? 10_000,
    onError: options.onError ?? ((error) => console.warn(`logkestrel-logger: ${error.message}`)),
    fetch: options.fetch ?? fetch,
  });
  // Runs when a script ends by itself. process.exit() and signals skip it: call flush() there.
  process.once('beforeExit', () => void transport.flush());

  const build = (bound: Fields): Logger => {
    const write = (level: Level, input: string | Error, fields: Fields = {}) => {
      if (LEVELS.indexOf(level) < minimum) return;
      const { traceId, ...rest } = { ...bound, ...fields };
      // log.error('Charge failed', { error }) keeps the stack trace, under a message that groups well.
      const attached = Object.values(rest).find((v) => v instanceof Error);
      const text = input instanceof Error ? describe(input) : String(input);
      const message = attached ? `${text}\n${describe(attached)}` : text;

      if (options.console) console[CONSOLE[level]](`[${level}] ${message}`, rest);
      const now = Date.now();
      transport.push({
        id: createId(now),
        timestamp: new Date(now).toISOString(),
        level,
        // The API refuses empty messages.
        message: truncate(message, MAX_MESSAGE) || '(empty message)',
        host,
        ...(traceId ? { traceId: String(traceId).slice(0, 100) } : {}),
        attributes: toAttributes(rest),
      });
    };
    const at =
      (level: Level): LogMethod =>
      (message, fields) => {
        try {
          write(level, message, fields);
        } catch {
          // Such as a getter that throws. Logging must never take the app down.
        }
      };
    return {
      debug: at('debug'),
      info: at('info'),
      warn: at('warn'),
      error: at('error'),
      fatal: at('fatal'),
      child: (fields) => build({ ...bound, ...fields }),
      flush: () => transport.flush(),
    };
  };
  return build({});
}
