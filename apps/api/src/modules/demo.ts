import { type DemoStatus, OutageBody, type Scenario } from '@logkestrel/shared';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Deps } from '../app.ts';
import { HttpError } from '../lib/errors.ts';
import { requireAdmin } from './auth.ts';
import {
  DEMO_SERVICES,
  type DemoLog,
  type DemoService,
  hostMetrics,
  shopperRequest,
  trafficLevel,
} from './demo-traffic.ts';
import type { IngestService } from './ingest.ts';

const TICK_MS = 1_000;
const METRICS_EVERY_MS = 10_000;
const OUTAGE_MS = 90_000;
export const REQUESTS_PER_SECOND = 0.6;
/** Clients retry when things break, so an outage brings more traffic, not less. */
const OUTAGE_SURGE = 4;

export class DemoSimulator {
  readonly #ingest: IngestService;
  readonly #log: FastifyBaseLogger;
  #timers: NodeJS.Timeout[] = [];
  #queue: { at: number; entry: DemoLog }[] = [];
  #outage: { scenario: Scenario; endsAt: number } | null = null;

  constructor(ingest: IngestService, log: FastifyBaseLogger) {
    this.#ingest = ingest;
    this.#log = log;
  }

  get running() {
    return this.#timers.length > 0;
  }

  get outage() {
    return this.#outage && this.#outage.endsAt > Date.now() ? this.#outage : null;
  }

  status(): DemoStatus {
    const outage = this.outage;
    return {
      enabled: this.running,
      outage: outage && { scenario: outage.scenario, endsAt: new Date(outage.endsAt).toISOString() },
    };
  }

  trigger(scenario: Scenario) {
    this.#outage = { scenario, endsAt: Date.now() + OUTAGE_MS };
  }

  start() {
    const guard = (work: () => Promise<void>) => () =>
      void work().catch((error) => this.#log.warn(error, 'demo traffic failed'));
    this.#timers = [
      setInterval(
        guard(() => this.#sendLogs()),
        TICK_MS,
      ),
      setInterval(
        guard(() => this.#sendMetrics()),
        METRICS_EVERY_MS,
      ),
    ];
  }

  stop() {
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
  }

  async #sendLogs() {
    const now = new Date();
    const scenario = this.outage?.scenario ?? null;
    const expected = REQUESTS_PER_SECOND * trafficLevel(now) * (scenario ? OUTAGE_SURGE : 1);
    const count = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      for (const entry of shopperRequest(now, scenario)) {
        this.#queue.push({ at: Date.parse(entry.log.timestamp ?? ''), entry });
      }
    }
    // A request can take seconds; hold each line back until the moment it "happens".
    const due = this.#queue.filter((q) => q.at <= now.getTime());
    this.#queue = this.#queue.filter((q) => q.at > now.getTime());
    const byService = Map.groupBy(due, (q) => q.entry.service);
    await Promise.all(
      [...byService].map(([service, items]) =>
        this.#ingest.logs(
          service,
          items.map((q) => q.entry.log),
        ),
      ),
    );
  }

  async #sendMetrics() {
    const now = new Date();
    const scenario = this.outage?.scenario ?? null;
    await Promise.all(
      (Object.keys(DEMO_SERVICES) as DemoService[]).map((service) =>
        this.#ingest.metrics(service, hostMetrics(service, now, scenario)),
      ),
    );
  }
}

export function demoRoutes({ demo }: Deps) {
  return async (app: FastifyInstance) => {
    app.get('/demo', async () => demo.status());
    app.post('/demo/outage', { preHandler: requireAdmin }, async (request) => {
      if (!demo.running) throw new HttpError(409, 'demo_disabled', 'Start the API with DEMO_MODE=true');
      demo.trigger(OutageBody.parse(request.body).scenario);
      return demo.status();
    });
  };
}
