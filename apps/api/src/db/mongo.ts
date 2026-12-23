import type { AttributeValue, Level } from '@logkestrel/shared';
import { type Collection, type Db, MongoClient, type ObjectId } from 'mongodb';
import type { Config } from '../config.ts';

export interface LogDoc {
  _id: ObjectId;
  ts: Date;
  level: Level;
  service: string;
  host: string;
  message: string;
  traceId: string | null;
  fingerprint: string | null;
  attributes: Record<string, AttributeValue>;
}

export interface MetricDoc {
  ts: Date;
  meta: { service: string; host: string };
  cpu: number;
  memory: number;
  latency: number;
  throughput: number;
}

export interface Mongo {
  client: MongoClient;
  db: Db;
  logs: Collection<LogDoc>;
  metrics: Collection<MetricDoc>;
}

export async function connectMongo(url: string): Promise<Mongo> {
  const client = await new MongoClient(url, { serverSelectionTimeoutMS: 5_000 }).connect();
  const db = client.db();
  return { client, db, logs: db.collection('logs'), metrics: db.collection('metrics') };
}

const DAY = 86_400;

export async function prepareMongo(
  { db, logs }: Mongo,
  config: Pick<Config, 'LOG_RETENTION_DAYS' | 'METRIC_RETENTION_DAYS'>,
): Promise<void> {
  const logTtl = config.LOG_RETENTION_DAYS * DAY;
  const metricTtl = config.METRIC_RETENTION_DAYS * DAY;

  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  if (!existing.has('metrics')) {
    // Time-series collections store samples column-wise per service and host, a fraction of the size.
    await db
      .createCollection('metrics', {
        timeseries: { timeField: 'ts', metaField: 'meta', granularity: 'seconds' },
        expireAfterSeconds: metricTtl,
      })
      .catch(ignoreAlreadyExists);
  }
  await db.command({ collMod: 'metrics', expireAfterSeconds: metricTtl });

  if (!existing.has('logs')) await db.createCollection('logs').catch(ignoreAlreadyExists);
  const ttlName = 'ts_ttl';
  const hasTtl = (await logs.indexes()).some((i) => i.name === ttlName);
  if (hasTtl) {
    await db.command({ collMod: 'logs', index: { name: ttlName, expireAfterSeconds: logTtl } });
  }
  await logs.createIndexes([
    ...(hasTtl ? [] : [{ key: { ts: 1 as const }, name: ttlName, expireAfterSeconds: logTtl }]),
    // Equality first, then the sort: each filtered view reads newest-first straight off an index.
    { key: { ts: -1, _id: -1 } },
    { key: { service: 1, ts: -1, _id: -1 } },
    { key: { level: 1, ts: -1, _id: -1 } },
    // Only logs that have the field. Written as "> ''" because the planner can tell that any
    // non-empty string matches it; with "$type: string" it can't, and scans everything instead.
    { key: { traceId: 1, ts: -1 }, name: 'trace', partialFilterExpression: { traceId: { $gt: '' } } },
    {
      key: { fingerprint: 1, ts: -1 },
      name: 'fingerprint',
      partialFilterExpression: { fingerprint: { $gt: '' } },
    },
  ]);
  // Earlier versions created these with the "$type" condition.
  for (const { name } of await logs.indexes()) {
    if (name === 'traceId_1_ts_-1' || name === 'fingerprint_1_ts_-1') await logs.dropIndex(name);
  }
}

function ignoreAlreadyExists(error: unknown) {
  if ((error as { codeName?: string }).codeName !== 'NamespaceExists') throw error;
}
