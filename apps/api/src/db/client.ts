import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type Database = ReturnType<typeof drizzle<typeof schema>>;

/** VPS is 1 vCPU / 2 Go: a small pool keeps Postgres from being overrun. */
const MAX_POOL_CONNECTIONS = 10;

export function createDatabase(connectionString: string): Database {
  const pool = new Pool({ connectionString, max: MAX_POOL_CONNECTIONS });
  return drizzle(pool, { schema });
}
