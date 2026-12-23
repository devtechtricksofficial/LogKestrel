import type { AttributeValue } from './sanitize.ts';

export interface Entry {
  id: string;
  timestamp: string;
  level: string;
  message: string;
  host: string;
  traceId?: string;
  attributes: Record<string, AttributeValue>;
}

export interface TransportOptions {
  url: string;
  apiKey: string;
  flushIntervalMs: number;
  maxBatch: number;
  maxQueue: number;
  maxRetries: number;
  timeoutMs: number;
  onError: (error: Error) => void;
  fetch: typeof fetch;
}

/** The server accepts 5 MB. Staying well under leaves room for JSON escaping. */
const MAX_BATCH_CHARS = 1_000_000;
const MAX_BACKOFF_MS = 30_000;

class Rejected extends Error {}

const errorOf = (value: unknown) => (value instanceof Error ? value : new Error(String(value)));

/** Queues entries in memory and sends them in the background, one batch at a time and in order. */
export class Transport {
  readonly #options: TransportOptions;
  readonly #endpoint: string;
  #queue: string[] = [];
  #dropped = 0;
  #timer: NodeJS.Timeout | undefined;
  #sending: Promise<void> | undefined;

  constructor(options: TransportOptions) {
    this.#options = options;
    this.#endpoint = `${options.url.replace(/\/+$/, '')}/v1/logs`;
  }

  push(entry: Entry): void {
    // Serialised now, so later changes to the caller's objects can't alter what was logged.
    this.#queue.push(JSON.stringify(entry));
    if (this.#queue.length > this.#options.maxQueue) {
      this.#queue.shift();
      this.#dropped++;
    }
    if (this.#queue.length >= this.#options.maxBatch) void this.flush();
    else this.#schedule();
  }

  /** Resolves once everything queued so far was delivered or given up on. Never rejects. */
  flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#sending ??= this.#drain().finally(() => {
      this.#sending = undefined;
      if (this.#queue.length) this.#schedule();
    });
    return this.#sending;
  }

  #schedule() {
    if (this.#timer || this.#sending) return;
    this.#timer = setTimeout(() => void this.flush(), this.#options.flushIntervalMs);
    // A pending flush alone shouldn't keep a finished script running; the beforeExit hook sends the rest.
    this.#timer.unref();
  }

  async #drain() {
    while (this.#queue.length) {
      const batch = this.#nextBatch();
      try {
        await this.#send(batch);
      } catch (error) {
        this.#report(new Error(`Lost ${batch.length} logs: ${errorOf(error).message}`, { cause: error }));
      }
      if (this.#dropped) {
        this.#report(new Error(`Dropped ${this.#dropped} oldest logs because the queue was full`));
        this.#dropped = 0;
      }
    }
  }

  #nextBatch(): string[] {
    let count = 0;
    let chars = 0;
    for (const line of this.#queue) {
      chars += line.length;
      if (count >= this.#options.maxBatch || (count > 0 && chars > MAX_BATCH_CHARS)) break;
      count++;
    }
    return this.#queue.splice(0, count);
  }

  async #send(batch: string[]) {
    const body = `{"logs":[${batch.join(',')}]}`;
    for (let attempt = 0; ; attempt++) {
      let retryAfterMs = 0;
      try {
        const response = await this.#options.fetch(this.#endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.#options.apiKey}`,
            'content-type': 'application/json',
          },
          body,
          signal: AbortSignal.timeout(this.#options.timeoutMs),
        });
        const text = await response.text();
        if (response.ok) return;
        const message = `LogKestrel answered ${response.status} ${text.slice(0, 300)}`;
        // Sending the same request again can't fix a bad key or bad data.
        if (response.status < 500 && response.status !== 429 && response.status !== 408) {
          throw new Rejected(message);
        }
        retryAfterMs = Number(response.headers.get('retry-after') ?? 0) * 1_000 || 0;
        throw new Error(message);
      } catch (error) {
        if (error instanceof Rejected || attempt >= this.#options.maxRetries) throw error;
        // Exponential, with jitter so a fleet of servers doesn't come back in lockstep.
        const backoff = 500 * 2 ** attempt * (0.5 + Math.random() / 2);
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(MAX_BACKOFF_MS, Math.max(backoff, retryAfterMs))),
        );
      }
    }
  }

  #report(error: Error) {
    try {
      this.#options.onError(error);
    } catch {
      // A broken error handler must not break logging, let alone the app.
    }
  }
}
