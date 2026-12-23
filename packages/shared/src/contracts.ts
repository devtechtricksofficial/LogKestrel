import { z } from 'zod';
import { parseQuery } from './query.ts';

/* ---------- Logs ---------- */

export const LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'] as const;
export const Level = z.enum(LEVELS);
export type Level = z.infer<typeof Level>;

export type AttributeValue = string | number | boolean | null;

/** What a client sends. The service name is taken from the API key, so it can't be spoofed. */
export const LogInput = z.object({
  /** Chosen by the sender, so a batch that is sent twice is stored once. */
  id: z
    .string()
    .regex(/^[0-9a-f]{24}$/, 'use 24 lowercase hex digits')
    .optional(),
  timestamp: z.iso.datetime({ offset: true }).optional(),
  level: Level,
  message: z.string().min(1).max(8_000),
  host: z.string().max(200).default('unknown'),
  traceId: z.string().max(100).optional(),
  attributes: z
    .record(
      z.string().regex(/^[A-Za-z_][\w-]{0,63}$/, 'use letters, digits, _ or -'),
      z.union([z.string().max(4_000), z.number(), z.boolean(), z.null()]),
    )
    .default({}),
});
export type LogInput = z.input<typeof LogInput>;

export const IngestLogsBody = z.object({ logs: z.array(LogInput).min(1).max(1_000) });

export interface LogEntry {
  id: string;
  timestamp: string;
  level: Level;
  service: string;
  host: string;
  message: string;
  traceId: string | null;
  fingerprint: string | null;
  attributes: Record<string, AttributeValue>;
}

export interface LogPage {
  items: LogEntry[];
  nextCursor: string | null;
}

export interface HistogramBucket {
  start: string;
  total: number;
  warn: number;
  error: number;
}
export interface Histogram {
  bucketMs: number;
  buckets: HistogramBucket[];
}

export interface FacetValue {
  value: string;
  count: number;
}
export interface Facets {
  total: number;
  level: FacetValue[];
  service: FacetValue[];
  host: FacetValue[];
}

export interface LiveBatch {
  items: LogEntry[];
  /** Matching logs left out because they arrived faster than the stream sends. */
  dropped: number;
}

export interface Trace {
  traceId: string;
  /** Oldest first. */
  logs: LogEntry[];
  truncated: boolean;
}

/* ---------- AI explanations ---------- */

export interface Explanation {
  /** Markdown limited to headings, paragraphs, bullets and inline code. */
  body: string;
  /** The occurrence it was written for. Other errors with the same fingerprint share it. */
  logId: string;
  createdAt: string;
}
export interface ExplanationStatus {
  enabled: boolean;
  latest: Explanation | null;
}

/* ---------- Metrics ---------- */

export const METRICS = ['cpu', 'memory', 'latency', 'throughput'] as const;
export const MetricName = z.enum(METRICS);
export type MetricName = z.infer<typeof MetricName>;

export const METRIC_META: Record<MetricName, { label: string; unit: string; hint: string }> = {
  cpu: { label: 'CPU', unit: '%', hint: 'Average across hosts' },
  memory: { label: 'Memory', unit: '%', hint: 'Average across hosts' },
  latency: { label: 'Response time', unit: 'ms', hint: 'Average p95 across hosts' },
  throughput: { label: 'Throughput', unit: 'req/s', hint: 'Average per host' },
};

export const MetricSample = z.object({
  timestamp: z.iso.datetime({ offset: true }).optional(),
  host: z.string().min(1).max(200),
  cpu: z.number().min(0).max(100),
  memory: z.number().min(0).max(100),
  latency: z.number().min(0),
  throughput: z.number().min(0),
});
export type MetricSample = z.infer<typeof MetricSample>;

export const IngestMetricsBody = z.object({ samples: z.array(MetricSample).min(1).max(1_000) });

export interface MetricSeries {
  service: string;
  points: (number | null)[];
}
export interface MetricsResponse {
  bucketMs: number;
  timestamps: string[];
  metrics: Record<MetricName, MetricSeries[]>;
}

/* ---------- Overview ---------- */

export interface ServiceHealth {
  service: string;
  total: number;
  errors: number;
  errorRate: number;
  latency: number | null;
  /** Errors per histogram bucket. */
  trend: number[];
}
export interface ErrorGroup {
  fingerprint: string;
  service: string;
  message: string;
  count: number;
  lastSeen: string;
}
export interface Overview {
  totals: { logs: number; errors: number; errorRate: number };
  previous: { logs: number; errors: number; errorRate: number };
  histogram: Histogram;
  services: ServiceHealth[];
  topErrors: ErrorGroup[];
}

/* ---------- Alerts ---------- */

export const SEVERITIES = ['critical', 'warning'] as const;
export const Severity = z.enum(SEVERITIES);
export type Severity = z.infer<typeof Severity>;

const windowMinutes = z.number().int().min(1).max(1_440);
const serviceScope = z.string().max(64).nullable();

export const AlertCondition = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('log_count'),
    query: z
      .string()
      .max(500)
      .superRefine((value, ctx) => {
        for (const message of parseQuery(value).errors) ctx.addIssue({ code: 'custom', message });
      }),
    threshold: z.number().int().min(0),
    windowMinutes,
  }),
  z.object({
    kind: z.literal('error_rate'),
    service: serviceScope,
    threshold: z.number().min(0).max(100),
    windowMinutes,
  }),
  z.object({
    kind: z.literal('metric'),
    metric: MetricName,
    service: serviceScope,
    threshold: z.number().min(0),
    windowMinutes,
  }),
]);
export type AlertCondition = z.infer<typeof AlertCondition>;

export const AlertRuleInput = z.object({
  name: z.string().trim().min(1, 'Give the rule a name').max(120),
  severity: Severity,
  enabled: z.boolean(),
  condition: AlertCondition,
});
export type AlertRuleInput = z.infer<typeof AlertRuleInput>;

export interface AlertRule extends AlertRuleInput {
  id: string;
  createdAt: string;
  firing: boolean;
}

export type IncidentStatus = 'open' | 'acknowledged' | 'resolved';
export interface Incident {
  id: string;
  ruleId: string;
  ruleName: string;
  severity: Severity;
  condition: AlertCondition;
  status: IncidentStatus;
  value: number;
  peakValue: number;
  openedAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  resolvedAt: string | null;
}
export interface IncidentEvent {
  type: 'opened' | 'acknowledged' | 'resolved';
  incident: Incident;
}

export function conditionUnit(c: AlertCondition): string {
  if (c.kind === 'log_count') return 'logs';
  return c.kind === 'error_rate' ? '%' : METRIC_META[c.metric].unit;
}

export function formatConditionValue(c: AlertCondition, value: number): string {
  const n = Number(value.toFixed(value < 10 && c.kind !== 'log_count' ? 1 : 0)).toLocaleString('en');
  const unit = conditionUnit(c);
  return unit === '%' ? `${n}%` : `${n} ${unit === 'logs' && value === 1 ? 'log' : unit}`;
}

export function describeCondition(c: AlertCondition): string {
  const limit = formatConditionValue(c, c.threshold);
  if (c.kind === 'log_count')
    return `More than ${limit} matching ${c.query.trim() || 'anything'} in ${c.windowMinutes} min`;
  const subject = c.kind === 'error_rate' ? 'Error rate' : METRIC_META[c.metric].label;
  return `${subject} above ${limit} on ${c.service ?? 'all services'} over ${c.windowMinutes} min`;
}

/* ---------- Accounts, services and keys ---------- */

export const LoginBody = z.object({ email: z.email().max(254), password: z.string().min(1).max(200) });
export type LoginBody = z.infer<typeof LoginBody>;

export type Role = 'admin' | 'viewer';
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export const ServiceInput = z.object({
  name: z
    .string()
    .regex(/^[a-z][a-z0-9-]{1,62}$/, 'Use 2–63 lowercase letters, digits or hyphens, starting with a letter'),
  description: z.string().trim().max(200).default(''),
});
export type ServiceInput = z.input<typeof ServiceInput>;

export const ApiKeyInput = z.object({ name: z.string().trim().min(1, 'Name the key').max(80) });

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}
export interface Service {
  id: string;
  name: string;
  description: string;
  keys: ApiKey[];
}
/** The secret is returned once, at creation. Only its hash is stored. */
export interface CreatedApiKey extends ApiKey {
  secret: string;
}

/* ---------- Demo ---------- */

export const SCENARIOS = ['payments-timeout', 'catalog-db'] as const;
export const OutageBody = z.object({ scenario: z.enum(SCENARIOS) });
export type Scenario = (typeof SCENARIOS)[number];
export interface DemoStatus {
  enabled: boolean;
  outage: { scenario: Scenario; endsAt: string } | null;
}

export interface ApiError {
  error: { code: string; message: string; fields?: Record<string, string> };
}
