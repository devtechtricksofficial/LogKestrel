import { randomBytes } from 'node:crypto';
import type { Role } from '@logkestrel/shared';
import pg from 'pg';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { connectMongo, prepareMongo } from '../src/db/mongo.ts';
import { connectPostgres, migrate } from '../src/db/postgres.ts';
import { createUser } from '../src/modules/auth.ts';

/** Boots the real app on throwaway databases, one pair per test file. */
export async function startTestApp(env: Record<string, string> = {}) {
  const name = `logkestrel_test_${randomBytes(4).toString('hex')}`;
  const base = loadConfig({
    NODE_ENV: 'test',
    MONGO_URL: process.env.MONGO_URL,
    POSTGRES_URL: process.env.POSTGRES_URL,
    ...env,
  });
  const withDatabase = (url: string) => Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const config = {
    ...base,
    MONGO_URL: withDatabase(base.MONGO_URL),
    POSTGRES_URL: withDatabase(base.POSTGRES_URL),
  };

  const root = new pg.Client(base.POSTGRES_URL);
  await root.connect();
  await root.query(`CREATE DATABASE ${name}`);

  const sql = connectPostgres(config.POSTGRES_URL);
  await migrate(sql);
  const mongo = await connectMongo(config.MONGO_URL);
  await prepareMongo(mongo, config);
  const built = await buildApp({ config, sql, mongo });

  const password = 'correct horse battery';
  for (const role of ['admin', 'viewer'] as const) {
    await createUser(sql, { email: `${role}@test.dev`, name: role, password, role });
  }

  return {
    ...built,
    password,
    /** Signs in and returns a function that calls the API as that user. */
    async as(role: Role) {
      const login = await built.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: `${role}@test.dev`, password },
      });
      const cookie = String(login.headers['set-cookie']).split(';')[0] ?? '';
      return async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => {
        const res = await built.app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
        return { status: res.statusCode, body: res.body ? res.json() : null };
      };
    },
    async close() {
      await built.app.close();
      await mongo.db.dropDatabase();
      await mongo.client.close();
      await sql.end();
      await root.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await root.end();
    },
  };
}
export type TestApp = Awaited<ReturnType<typeof startTestApp>>;
