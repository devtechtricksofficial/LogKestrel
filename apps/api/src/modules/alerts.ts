import { AlertCondition, type AlertRule, AlertRuleInput } from '@tailboard/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.ts';
import { notFound } from '../lib/errors.ts';
import { openEventStream } from '../lib/sse.ts';
import { listIncidents, measure } from './alert-engine.ts';
import { requireAdmin } from './auth.ts';
import { IdParams } from './services.ts';

const RULE_SELECT = `
  SELECT r.id, r.name, r.severity, r.enabled, r.condition, r.created_at AS "createdAt",
         EXISTS (SELECT 1 FROM incidents i WHERE i.rule_id = r.id AND i.resolved_at IS NULL) AS firing
    FROM alert_rules r`;

export function alertRoutes({ sql, mongo, bus, alerts }: Deps) {
  const readRule = async (id: string) => {
    const { rows } = await sql.query<AlertRule>(`${RULE_SELECT} WHERE r.id = $1`, [id]);
    if (!rows[0]) throw notFound('Alert rule');
    return rows[0];
  };

  return async (app: FastifyInstance) => {
    app.get(
      '/alerts/rules',
      async () => (await sql.query<AlertRule>(`${RULE_SELECT} ORDER BY r.created_at`)).rows,
    );

    app.post('/alerts/rules', { preHandler: requireAdmin }, async (request, reply) => {
      const rule = AlertRuleInput.parse(request.body);
      const { rows } = await sql.query<{ id: string }>(
        'INSERT INTO alert_rules (name, severity, enabled, condition) VALUES ($1, $2, $3, $4) RETURNING id',
        [rule.name, rule.severity, rule.enabled, rule.condition],
      );
      return reply.code(201).send(await readRule(rows[0]!.id));
    });

    app.put('/alerts/rules/:id', { preHandler: requireAdmin }, async (request) => {
      const { id } = IdParams.parse(request.params);
      const rule = AlertRuleInput.parse(request.body);
      const { rowCount } = await sql.query(
        `UPDATE alert_rules SET name = $2, severity = $3, enabled = $4, condition = $5, updated_at = now()
          WHERE id = $1`,
        [id, rule.name, rule.severity, rule.enabled, rule.condition],
      );
      if (!rowCount) throw notFound('Alert rule');
      // A paused rule is no longer evaluated, so nothing else would ever close its incident.
      if (!rule.enabled) await alerts.resolve(id);
      return readRule(id);
    });

    app.delete('/alerts/rules/:id', { preHandler: requireAdmin }, async (request, reply) => {
      const { id } = IdParams.parse(request.params);
      const { rowCount } = await sql.query('DELETE FROM alert_rules WHERE id = $1', [id]);
      if (!rowCount) throw notFound('Alert rule');
      return reply.code(204).send();
    });

    /** What a condition measures right now, so thresholds are chosen against real data. */
    app.post('/alerts/preview', async (request) => ({
      value: await measure(mongo, AlertCondition.parse(request.body)),
    }));

    app.get('/alerts/incidents', async (request) => {
      const { limit } = z
        .object({ limit: z.coerce.number().int().min(1).max(200).default(50) })
        .parse(request.query);
      return listIncidents(sql, limit);
    });

    app.post('/alerts/incidents/:id/acknowledge', { preHandler: requireAdmin }, async (request) => {
      const { id } = IdParams.parse(request.params);
      const { rowCount } = await sql.query(
        `UPDATE incidents SET acknowledged_at = now(), acknowledged_by = $2
          WHERE id = $1 AND acknowledged_at IS NULL AND resolved_at IS NULL`,
        [id, request.user?.id],
      );
      if (!rowCount) throw notFound('Open incident');
      return alerts.announce('acknowledged', id);
    });

    app.get('/alerts/stream', async (request, reply) => {
      const stream = openEventStream(request, reply);
      stream.onClose(bus.onIncident((event) => stream.send('incident', event)));
    });
  };
}
