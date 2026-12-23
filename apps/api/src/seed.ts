/**
 * Creates the demo accounts, services, alert rules and two days of history.
 * Safe to run twice: it stops if there are already logs, unless you pass --reset.
 */
import { type AlertRuleInput, METRICS, type Scenario } from '@logkestrel/shared';
import { DEMO_ACCOUNT, loadConfig } from './config.ts';
import { connectMongo, type LogDoc, type MetricDoc, prepareMongo } from './db/mongo.ts';
import { connectPostgres, migrate } from './db/postgres.ts';
import { createUser } from './modules/auth.ts';
import { REQUESTS_PER_SECOND } from './modules/demo.ts';
import {
  DEMO_SERVICES,
  type DemoService,
  hostMetrics,
  shopperRequest,
  trafficLevel,
} from './modules/demo-traffic.ts';
import { toLogDoc } from './modules/ingest.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Two days, so the default 24-hour view has a full previous day to compare with. */
const HISTORY = 48 * HOUR;

const config = loadConfig();
const sql = connectPostgres(config.POSTGRES_URL);
await migrate(sql);
const mongo = await connectMongo(config.MONGO_URL);
await prepareMongo(mongo, config);

if (process.argv.includes('--reset')) {
  await Promise.all([
    mongo.logs.deleteMany({}),
    mongo.metrics.deleteMany({}),
    sql.query('TRUNCATE users, services, alert_rules CASCADE'),
  ]);
} else if (await mongo.logs.findOne({})) {
  console.log('There are already logs, so nothing was changed. Use "npm run seed -- --reset" to start over.');
  await Promise.all([mongo.client.close(), sql.end()]);
  process.exit(0);
}

const admin = {
  email: config.ADMIN_EMAIL || DEMO_ACCOUNT.email,
  password: config.ADMIN_PASSWORD || DEMO_ACCOUNT.password,
};
const viewer = { email: 'viewer@logkestrel.dev', password: DEMO_ACCOUNT.password };
await createUser(sql, { ...admin, name: 'Demo Admin', role: 'admin' });
if (!config.ADMIN_PASSWORD) await createUser(sql, { ...viewer, name: 'Demo Viewer', role: 'viewer' });

const services = Object.entries(DEMO_SERVICES) as [DemoService, { description: string }][];
for (const [name, { description }] of services) {
  await sql.query('INSERT INTO services (name, description) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    name,
    description,
  ]);
}

const rules = {
  payments: {
    name: 'Payments are failing',
    severity: 'critical',
    enabled: true,
    condition: { kind: 'error_rate', service: 'payments', threshold: 15, windowMinutes: 2 },
  },
  checkout: {
    name: 'Checkout is slow',
    severity: 'warning',
    enabled: true,
    condition: { kind: 'metric', metric: 'latency', service: 'checkout', threshold: 600, windowMinutes: 2 },
  },
  fatal: {
    name: 'A process crashed',
    severity: 'critical',
    enabled: true,
    condition: { kind: 'log_count', query: 'level:fatal', threshold: 0, windowMinutes: 2 },
  },
  pool: {
    name: 'Catalog is out of database connections',
    severity: 'warning',
    enabled: true,
    condition: {
      kind: 'log_count',
      query: 'service:catalog level:error "database connection"',
      threshold: 10,
      windowMinutes: 2,
    },
  },
} satisfies Record<string, AlertRuleInput>;

const ruleIds = {} as Record<keyof typeof rules, string>;
for (const [key, rule] of Object.entries(rules)) {
  const { rows } = await sql.query<{ id: string }>(
    'INSERT INTO alert_rules (name, severity, enabled, condition) VALUES ($1, $2, $3, $4) RETURNING id',
    [rule.name, rule.severity, rule.enabled, rule.condition],
  );
  ruleIds[key as keyof typeof rules] = rows[0]!.id;
}

const now = Date.now();
const outages: { scenario: Scenario; start: number; end: number }[] = [
  { scenario: 'catalog-db', start: now - 15.5 * HOUR, end: now - 15.5 * HOUR + 14 * MINUTE },
  { scenario: 'payments-timeout', start: now - 5 * HOUR, end: now - 5 * HOUR + 22 * MINUTE },
];
const outageAt = (t: number) => outages.find((o) => t >= o.start && t < o.end)?.scenario ?? null;

let logs: LogDoc[] = [];
let count = 0;
const flush = async () => {
  if (logs.length) await mongo.logs.insertMany(logs, { ordered: false });
  count += logs.length;
  logs = [];
};
for (let t = now - HISTORY; t < now; t += 1_000) {
  const scenario = outageAt(t);
  const expected = REQUESTS_PER_SECOND * trafficLevel(new Date(t)) * (scenario ? 2 : 1);
  for (let i = Math.floor(expected + Math.random()); i > 0; i--) {
    for (const { service, log } of shopperRequest(new Date(t), scenario)) {
      if (Date.parse(log.timestamp ?? '') < now) logs.push(toLogDoc(service, log));
    }
  }
  if (logs.length > 5_000) await flush();
}
await flush();

const samples: MetricDoc[] = [];
for (let t = now - HISTORY; t < now; t += 30_000) {
  for (const [service] of services) {
    for (const sample of hostMetrics(service, new Date(t), outageAt(t))) {
      samples.push({
        ts: new Date(t),
        meta: { service, host: sample.host },
        ...(Object.fromEntries(METRICS.map((m) => [m, sample[m]])) as Pick<
          MetricDoc,
          (typeof METRICS)[number]
        >),
      });
    }
  }
}
await mongo.metrics.insertMany(samples, { ordered: false });

const history: {
  rule: keyof typeof rules;
  outage: number;
  peak: number;
  last: number;
  acknowledged: boolean;
}[] = [
  { rule: 'pool', outage: 0, peak: 74, last: 8, acknowledged: true },
  { rule: 'fatal', outage: 0, peak: 6, last: 0, acknowledged: false },
  { rule: 'payments', outage: 1, peak: 29, last: 11.8, acknowledged: true },
  { rule: 'checkout', outage: 1, peak: 1_690, last: 540, acknowledged: false },
];
for (const h of history) {
  const { start, end } = outages[h.outage]!;
  await sql.query(
    `INSERT INTO incidents (rule_id, condition, value, peak_value, opened_at, acknowledged_at, acknowledged_by, resolved_at)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6::timestamptz IS NULL THEN NULL ELSE (SELECT id FROM users WHERE role = 'admin' LIMIT 1) END, $7)`,
    [
      ruleIds[h.rule],
      rules[h.rule].condition,
      h.last,
      h.peak,
      new Date(start + 1.2 * MINUTE),
      h.acknowledged ? new Date(start + 4 * MINUTE) : null,
      new Date(end + 1.7 * MINUTE),
    ],
  );
}

console.log(
  `Seeded ${count.toLocaleString('en')} logs and ${samples.length.toLocaleString('en')} metric samples.`,
);
console.log(`Sign in as ${admin.email}${config.ADMIN_PASSWORD ? '' : ` / ${admin.password}`}`);
await Promise.all([mongo.client.close(), sql.end()]);
