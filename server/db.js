import { readdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const DATABASE_URL = process.env.DATABASE_URL;

export const pool = DATABASE_URL
  ? new Pool({
      connectionString: DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    })
  : null;

if (pool) {
  pool.on('error', (err) => {
    console.error('❌ Unexpected PostgreSQL pool error:', err.message);
  });
}

/**
 * Initialize database schema idempotently from sorted SQL files in server/migrations/.
 */
export async function initSchema() {
  if (!pool) {
    console.warn('⚠️ DATABASE_URL not set — PostgreSQL routes will return 503 until configured.');
    return;
  }

  const migrationsDir = join(__dirname, 'migrations');
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    await pool.query(sql);
  }
  console.log(`✅ PostgreSQL schema verified (${files.join(', ')})`);
}

/**
 * Execute a parameterized SQL query.
 */
export async function query(text, params = []) {
  if (!pool) {
    const err = new Error('Database not configured');
    err.statusCode = 503;
    throw err;
  }
  return pool.query(text, params);
}

/**
 * Execute a callback inside a PostgreSQL transaction.
 */
export async function withTransaction(fn) {
  if (!pool) {
    const err = new Error('Database not configured');
    err.statusCode = 503;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Check database connectivity for /health.
 */
export async function checkDbHealth() {
  if (!pool) return { configured: false, connected: false };
  try {
    await pool.query('SELECT 1');
    return { configured: true, connected: true };
  } catch {
    return { configured: true, connected: false };
  }
}
