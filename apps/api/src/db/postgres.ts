import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

export type Sql = pg.Pool;

export function connectPostgres(url: string): Sql {
  const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 5_000 });
  // Without a listener, an idle connection dropping would crash the process.
  pool.on('error', (error) => console.error('postgres: idle client error', error.message));
  return pool;
}

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

/** Applies pending .sql files in order. The advisory lock makes concurrent boots safe. */
export async function migrate(sql: Sql): Promise<void> {
  const client = await sql.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(
      'CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await client.query<{ name: string }>('SELECT name FROM migrations');
    const applied = new Set(rows.map((r) => r.name));
    for (const name of (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort()) {
      if (applied.has(name)) continue;
      const text = await readFile(new URL(name, MIGRATIONS), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(text);
        await client.query('INSERT INTO migrations (name) VALUES ($1)', [name]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${name} failed`, { cause: error });
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
}
