import {
  type AlertCondition,
  describeCondition,
  formatConditionValue,
  type Incident,
  type IncidentEvent,
} from '@logkestrel/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Filter } from 'mongodb';
import type { LogDoc, Mongo } from '../db/mongo.ts';
import type { Sql } from '../db/postgres.ts';
import type { EventBus } from '../lib/events.ts';
import { parseOrThrow, toMongoFilter } from './log-filter.ts';

/** Below this many logs, an error rate says more about chance than about health. */
const MIN_LOGS_FOR_RATE = 20;

/** Measures a condition over its window ending now. Null means there isn't enough data to judge. */
export async function measure(
  mongo: Mongo,
  condition: AlertCondition,
  now = new Date(),
): Promise<number | null> {
  const since = new Date(now.getTime() - condition.windowMinutes * 60_000);
  const ts = { $gte: since, $lte: now };

  if (condition.kind === 'log_count') {
    return mongo.logs.countDocuments({ $and: [{ ts }, toMongoFilter(parseOrThrow(condition.query))] });
  }
  if (condition.kind === 'error_rate') {
    const scope: Filter<LogDoc> = condition.service ? { ts, service: condition.service } : { ts };
    const [total, errors] = await Promise.all([
      mongo.logs.countDocuments(scope),
      mongo.logs.countDocuments({ ...scope, level: { $in: ['error', 'fatal'] } }),
    ]);
    return total < MIN_LOGS_FOR_RATE ? null : (errors / total) * 100;
  }
  const [row] = await mongo.metrics
    .aggregate<{ value: number }>([
      { $match: { ts, ...(condition.service ? { 'meta.service': condition.service } : {}) } },
      { $group: { _id: null, value: { $avg: `$${condition.metric}` } } },
    ])
    .toArray();
  return row?.value ?? null;
}

const INCIDENT_SELECT = `
  SELECT i.id, i.rule_id AS "ruleId", r.name AS "ruleName", r.severity, i.condition,
         i.value, i.peak_value AS "peakValue",
         CASE WHEN i.resolved_at IS NOT NULL THEN 'resolved'
              WHEN i.acknowledged_at IS NOT NULL THEN 'acknowledged'
              ELSE 'open' END AS status,
         i.opened_at AS "openedAt", i.acknowledged_at AS "acknowledgedAt",
         u.name AS "acknowledgedBy", i.resolved_at AS "resolvedAt"
    FROM incidents i
    JOIN alert_rules r ON r.id = i.rule_id
    LEFT JOIN users u ON u.id = i.acknowledged_by`;

/** Unresolved incidents first, the critical ones on top, then newest. */
export async function listIncidents(sql: Sql, limit: number): Promise<Incident[]> {
  const { rows } = await sql.query<Incident>(
    `${INCIDENT_SELECT} ORDER BY (i.resolved_at IS NULL) DESC, (i.resolved_at IS NULL AND r.severity = 'critical') DESC, i.opened_at DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

interface EngineRule {
  id: string;
  condition: AlertCondition;
  incidentId: string | null;
}

export class AlertEngine {
  readonly #sql: Sql;
  readonly #mongo: Mongo;
  readonly #bus: EventBus;
  readonly #log: FastifyBaseLogger;
  readonly #webhookUrl: string | undefined;
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;

  constructor(deps: {
    sql: Sql;
    mongo: Mongo;
    bus: EventBus;
    log: FastifyBaseLogger;
    webhookUrl?: string | undefined;
  }) {
    this.#sql = deps.sql;
    this.#mongo = deps.mongo;
    this.#bus = deps.bus;
    this.#log = deps.log;
    this.#webhookUrl = deps.webhookUrl;
  }

  start(intervalMs: number) {
    this.#timer = setInterval(() => {
      // Skip a tick rather than stack up when the database is slow.
      this.#running ??= this.tick()
        .catch((error) => this.#log.error(error, 'alert tick failed'))
        .finally(() => {
          this.#running = undefined;
        });
    }, intervalMs);
  }

  async stop() {
    clearInterval(this.#timer);
    await this.#running;
  }

  async tick(): Promise<void> {
    const { rows } = await this.#sql.query<EngineRule>(
      `SELECT r.id, r.condition, i.id AS "incidentId"
         FROM alert_rules r
         LEFT JOIN incidents i ON i.rule_id = r.id AND i.resolved_at IS NULL
        WHERE r.enabled`,
    );
    await Promise.all(
      rows.map((rule) =>
        this.#evaluate(rule).catch((error) =>
          this.#log.error({ err: error, ruleId: rule.id }, 'rule failed'),
        ),
      ),
    );
  }

  async #evaluate({ id, condition, incidentId }: EngineRule) {
    const value = await measure(this.#mongo, condition);
    if (value !== null && value > condition.threshold) {
      if (incidentId) {
        await this.#sql.query(
          'UPDATE incidents SET value = $2, peak_value = greatest(peak_value, $2) WHERE id = $1 AND resolved_at IS NULL',
          [incidentId, value],
        );
        return;
      }
      const { rows } = await this.#sql.query<{ id: string }>(
        `INSERT INTO incidents (rule_id, condition, value, peak_value) VALUES ($1, $2, $3, $3)
         ON CONFLICT (rule_id) WHERE resolved_at IS NULL DO NOTHING RETURNING id`,
        [id, condition, value],
      );
      if (rows[0]) await this.announce('opened', rows[0].id);
    } else if (incidentId) {
      await this.resolve(id, value);
    }
  }

  /** Closes a rule's active incident, if it has one. */
  async resolve(ruleId: string, value: number | null = null): Promise<void> {
    const { rows } = await this.#sql.query<{ id: string }>(
      `UPDATE incidents SET resolved_at = now(), value = coalesce($2, value)
        WHERE rule_id = $1 AND resolved_at IS NULL RETURNING id`,
      [ruleId, value],
    );
    if (rows[0]) await this.announce('resolved', rows[0].id);
  }

  async announce(type: IncidentEvent['type'], incidentId: string): Promise<Incident | undefined> {
    const { rows } = await this.#sql.query<Incident>(`${INCIDENT_SELECT} WHERE i.id = $1`, [incidentId]);
    const incident = rows[0];
    if (!incident) return undefined;
    this.#bus.publishIncident({ type, incident });
    if (type !== 'acknowledged') void this.#notify(type, incident);
    return incident;
  }

  async #notify(type: 'opened' | 'resolved', incident: Incident) {
    if (!this.#webhookUrl) return;
    const reading = formatConditionValue(incident.condition, incident.value);
    const text = `[${type === 'opened' ? incident.severity.toUpperCase() : 'RESOLVED'}] ${incident.ruleName}: ${describeCondition(incident.condition)} (now ${reading})`;
    try {
      const response = await fetch(this.#webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) this.#log.warn({ status: response.status }, 'alert webhook rejected');
    } catch (error) {
      this.#log.warn(error, 'alert webhook failed');
    }
  }
}
