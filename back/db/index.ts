import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_PG_CODES = new Set([
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (scale-to-zero wake-up)
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
]);

export function isTransientPgError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown; message?: unknown; cause?: unknown };
  if (typeof candidate.code === 'string' && TRANSIENT_PG_CODES.has(candidate.code)) {
    return true;
  }
  if (typeof candidate.message === 'string') {
    const msg = candidate.message.toLowerCase();
    if (
      msg.includes('connection terminated') ||
      msg.includes('connection error') ||
      msg.includes('terminating connection') ||
      msg.includes('econnreset') ||
      msg.includes('socket hang up')
    ) {
      return true;
    }
  }
  if (candidate.cause && candidate.cause !== err) {
    return isTransientPgError(candidate.cause);
  }
  return false;
}

export const createPool = (): Pool => {
  if (!global._postgresPool) {
    const databaseUrl = (process.env.DATABASE_URL || '').trim();
    const needsSsl =
      process.env.PGSSLMODE === 'require' ||
      /sslmode=require|neon\.tech|supabase\.co|render\.com/i.test(databaseUrl);

    global._postgresPool = new Pool(
      databaseUrl
        ? {
            connectionString: databaseUrl,
            ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
            max: 10,
            idleTimeoutMillis: 20_000,
            connectionTimeoutMillis: 20_000,
            keepAlive: true,
            keepAliveInitialDelayMillis: 10_000,
            allowExitOnIdle: true,
          }
        : {
            host: process.env.SQL_HOST,
            user: process.env.SQL_USER,
            password: process.env.SQL_PASSWORD,
            database: process.env.SQL_DB_NAME,
            max: 10,
            idleTimeoutMillis: 20_000,
            connectionTimeoutMillis: 20_000,
            keepAlive: true,
            keepAliveInitialDelayMillis: 10_000,
            allowExitOnIdle: true,
          },
    );

    global._postgresPool.on('error', (err) => {
      // Cloud SQL scale-to-zero and proxy rotations close idle sockets normally;
      // pg.Pool automatically discards the broken idle client and opens a fresh one.
      if (isTransientPgError(err)) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`PostgreSQL pool client reset: ${message}`);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export type PostgresHealthStatus = 'up' | 'down' | 'not-configured';

let lastPgCheckAt = 0;
let lastPgStatus: PostgresHealthStatus | null = null;

export async function checkPostgresHealth(force = false): Promise<PostgresHealthStatus> {
  if (!process.env.SQL_HOST) {
    lastPgStatus = 'not-configured';
    lastPgCheckAt = Date.now();
    return 'not-configured';
  }

  const now = Date.now();
  if (!force && lastPgStatus !== null && now - lastPgCheckAt < 5_000) {
    return lastPgStatus;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('PostgreSQL healthcheck timeout')), 1_200);
      }),
    ]);
    lastPgStatus = 'up';
  } catch {
    lastPgStatus = 'down';
  } finally {
    if (timer) clearTimeout(timer);
    lastPgCheckAt = Date.now();
  }
  return lastPgStatus;
}

export const db = drizzle(pool, { schema });
