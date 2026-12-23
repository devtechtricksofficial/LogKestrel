import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { connectMongo, prepareMongo } from './db/mongo.ts';
import { connectPostgres, migrate } from './db/postgres.ts';

const config = loadConfig();
const sql = connectPostgres(config.POSTGRES_URL);
await migrate(sql);
const mongo = await connectMongo(config.MONGO_URL);
await prepareMongo(mongo, config);

const { app, alerts, demo } = await buildApp({ config, sql, mongo });
await app.listen({ host: config.HOST, port: config.PORT });
alerts.start(config.ALERT_INTERVAL_SECONDS * 1_000);
if (config.DEMO_MODE) demo.start();
console.log(
  `LogKestrel API on http://${config.HOST}:${config.PORT}${config.DEMO_MODE ? ' (demo traffic on)' : ''}`,
);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  demo.stop();
  await alerts.stop();
  await app.close();
  await Promise.all([mongo.client.close(), sql.end()]);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
