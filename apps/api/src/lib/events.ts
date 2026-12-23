import { EventEmitter } from 'node:events';
import type { IncidentEvent } from '@logkestrel/shared';
import type { LogDoc } from '../db/mongo.ts';

/**
 * In-process pub/sub between ingestion, alerting and the live streams.
 * Running several API instances means swapping this for Redis pub/sub or NATS.
 */
export class EventBus {
  readonly #emitter = new EventEmitter<{ logs: [LogDoc[]]; incident: [IncidentEvent] }>().setMaxListeners(0);

  publishLogs(logs: LogDoc[]) {
    this.#emitter.emit('logs', logs);
  }
  onLogs(listener: (logs: LogDoc[]) => void): () => void {
    this.#emitter.on('logs', listener);
    return () => this.#emitter.off('logs', listener);
  }
  publishIncident(event: IncidentEvent) {
    this.#emitter.emit('incident', event);
  }
  onIncident(listener: (event: IncidentEvent) => void): () => void {
    this.#emitter.on('incident', listener);
    return () => this.#emitter.off('incident', listener);
  }
}
