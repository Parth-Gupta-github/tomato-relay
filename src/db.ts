import { readFile } from 'node:fs/promises';
import pg, { type Pool, type PoolClient } from 'pg';
import type { Config } from './config.js';
pg.types.setTypeParser(1700, Number); // numeric(12,2) is used for bounded currency values.
export type DB = Pool | PoolClient;
export function connect(config: Config) {
  const db = new pg.Pool({
    connectionString: config.url,
    max: config.poolSize,
    connectionTimeoutMillis: 15000,
    enableChannelBinding: true,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
    idle_in_transaction_session_timeout: 15000,
  });
  db.on('error', (e) => console.error('Postgres pool error', e.message));
  return db;
}
export async function transaction<T>(db: Pool, run: (tx: PoolClient) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try {
    await tx.query('BEGIN');
    const value = await run(tx);
    await tx.query('COMMIT');
    return value;
  } catch (e) {
    await tx.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    tx.release();
  }
}
export async function migrateDirect(config: Config) {
  const direct = connect({ ...config, url: config.directUrl, poolSize: 1 });
  try {
    await migrate(direct);
  } finally {
    await direct.end();
  }
}
export async function migrate(db: Pool) {
  await transaction(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(8091732)');
    await tx.query(
      'CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY, applied_at timestamptz DEFAULT now())',
    );
    for (const name of ['001_dispatch.sql']) {
      if ((await tx.query('SELECT 1 FROM migrations WHERE name=$1', [name])).rowCount) continue;
      await tx.query(await readFile(new URL('../db/' + name, import.meta.url), 'utf8'));
      await tx.query('INSERT INTO migrations(name) VALUES ($1)', [name]);
    }
  });
}
