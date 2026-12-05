import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { ensureProoflyPermissions } from './prooflyPermissions.ts';
import { seedInitialData } from './seed.ts';

export { ensureProoflyPermissions };

const { Pool, types } = pg;

// Preserve PostgreSQL DATE (OID 1082) as raw 'YYYY-MM-DD' strings to prevent timezone shift.
types.setTypeParser(1082, (val: string) => val);

export const DEFAULT_TENANT_ID = '11111111-1111-4111-8111-111111111111';

export type QueryExecutor = Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>;

export interface DatabaseStatus {
  configured: boolean;
  connected: boolean;
  error: string | null;
  migrationsApplied: string[];
}

const dbState: DatabaseStatus = {
  configured: false,
  connected: false,
  error: null,
  migrationsApplied: [],
};

let poolInstance: pg.Pool | null = null;

function hasPostgresConfig(): boolean {
  return Boolean(
    process.env.DATABASE_URL?.trim() ||
      (process.env.PGHOST?.trim() && process.env.PGDATABASE?.trim())
  );
}

function createPoolConfig(): pg.PoolConfig {
  const max = Number(process.env.DATABASE_POOL_MAX || 10);
  const sslMode = (process.env.DATABASE_SSL || '').trim().toLowerCase();
  const ssl =
    sslMode === 'true' || sslMode === 'require' || sslMode === '1'
      ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' }
      : false;

  if (process.env.DATABASE_URL?.trim()) {
    return {
      connectionString: process.env.DATABASE_URL.trim(),
      max: Number.isFinite(max) && max > 0 ? max : 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl,
    };
  }

  return {
    host: process.env.PGHOST?.trim(),
    port: Number(process.env.PGPORT || 5432),
    database: process.env.PGDATABASE?.trim(),
    user: process.env.PGUSER?.trim(),
    password: process.env.PGPASSWORD,
    max: Number.isFinite(max) && max > 0 ? max : 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl,
  };
}

export function getPool(): pg.Pool {
  if (!poolInstance) {
    if (!hasPostgresConfig()) {
      throw new Error(
        'PostgreSQL is not configured. Set DATABASE_URL (or PGHOST/PGDATABASE) and run migrations.'
      );
    }
    poolInstance = new Pool(createPoolConfig());
    poolInstance.on('error', (err) => {
      console.error('[PostgreSQL Pool Error]', err.message);
      dbState.connected = false;
      dbState.error = err.message;
    });
  }
  return poolInstance;
}

export function getDbStatus(): DatabaseStatus {
  return { ...dbState, migrationsApplied: [...dbState.migrationsApplied] };
}

export function isDatabaseReady(): boolean {
  return dbState.configured && dbState.connected;
}

export async function query<T extends pg.QueryResultRow = Record<string, any>>(
  text: string,
  params: unknown[] = [],
  executor?: QueryExecutor
): Promise<pg.QueryResult<T>> {
  const target = executor ?? getPool();
  return target.query<T>(text, params);
}

export async function queryOne<T extends pg.QueryResultRow = Record<string, any>>(
  text: string,
  params: unknown[] = [],
  executor?: QueryExecutor
): Promise<T | undefined> {
  const res = await query<T>(text, params, executor);
  return res.rows[0];
}

export async function withTransaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback failure when connection already dropped
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function runMigrations(): Promise<string[]> {
  const migrationsDir = path.resolve(process.cwd(), 'server', 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d+_.+\.sql$/.test(f) && !f.endsWith('.down.sql'))
    .sort();

  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(64) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const appliedRows = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations ORDER BY version ASC'
  );
  const applied = new Set(appliedRows.rows.map((r) => r.version));
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
    });
    newlyApplied.push(file);
    applied.add(file);
  }

  dbState.migrationsApplied = Array.from(applied).sort();
  return newlyApplied;
}

export async function initializeDatabase(): Promise<void> {
  dbState.configured = hasPostgresConfig();
  if (!dbState.configured) {
    dbState.connected = false;
    dbState.error =
      'DATABASE_URL is not configured. Configure PostgreSQL environment variables and run db:migrate.';
    console.warn(`[LeadFlow CRM] ${dbState.error}`);
    return;
  }

  try {
    const pool = getPool();
    await pool.query('SELECT 1');
    await runMigrations();
    if (process.env.AUTO_SEED_DEMO !== 'false') {
      await seedInitialData();
    }
    await ensureProoflyPermissions(pool);
    dbState.connected = true;
    dbState.error = null;
  } catch (err: any) {
    dbState.connected = false;
    dbState.error = err?.message || 'Failed to connect to PostgreSQL.';
    console.error('[LeadFlow CRM] PostgreSQL initialization failed:', dbState.error);
  }
}

export async function closeDatabase(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
  dbState.connected = false;
}
