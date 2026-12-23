import type { AlertCondition, Incident } from '@logkestrel/shared';

export function logsLink(q: string, range: Record<string, string> = { range: '24h' }): string {
  return `/logs?${new URLSearchParams({ q, ...range })}`;
}

export const traceLink = (traceId: string) => `/traces/${encodeURIComponent(traceId)}`;

/** Where to look when a condition fires. */
function conditionTarget(c: AlertCondition): { path: string; q?: string } {
  if (c.kind === 'metric') return { path: '/metrics' };
  if (c.kind === 'log_count') return { path: '/logs', q: c.query };
  return { path: '/logs', q: `level:error,fatal${c.service ? ` service:${c.service}` : ''}` };
}

export function incidentLink(incident: Incident): string {
  const { path, q } = conditionTarget(incident.condition);
  const opened = Date.parse(incident.openedAt);
  const params = new URLSearchParams(q === undefined ? {} : { q });
  if (incident.resolvedAt) {
    params.set('from', new Date(opened - incident.condition.windowMinutes * 60_000 - 300_000).toISOString());
    params.set('to', new Date(Date.parse(incident.resolvedAt) + 300_000).toISOString());
  } else {
    params.set(
      'range',
      Date.now() - opened < 10 * 60_000 ? '15m' : Date.now() - opened < 50 * 60_000 ? '1h' : '24h',
    );
  }
  return `${path}?${params}`;
}
