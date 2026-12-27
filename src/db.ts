import mysql from 'mysql2/promise';
import type { PoolConnection } from 'mysql2/promise';
import { config } from './config.js';
import { logger } from './logger.js';

export const connectionOptions = {
  host: config.DB_HOST,
  port: config.DB_PORT,
  user: config.DB_USER,
  password: config.DB_PASSWORD,
  database: config.DB_NAME,
  timezone: 'Z',
  decimalNumbers: true,
  // After MySQL restarts, the first login needs its public key. Without this, logins fail until
  // something else has logged in. MySQL is only reachable on this machine's private network.
  allowPublicKeyRetrieval: true,
};

export const pool = mysql.createPool({ ...connectionOptions, connectionLimit: config.DB_POOL_SIZE });

const MAX_ATTEMPTS = 5;
const RETRYABLE = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

/**
 * Runs `work` in one transaction and retries it when MySQL reports a deadlock,
 * so `work` must only touch the database.
 *
 * READ COMMITTED: after waiting for a row lock, every later read sees the latest
 * committed data. The default level would keep reading an older snapshot.
 */
export async function withTransaction<T>(work: (conn: PoolConnection) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const conn = await pool.getConnection();
    try {
      await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await conn.beginTransaction();
      const result = await work(conn);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback().catch(() => conn.destroy());
      const code = (err as { code?: string }).code ?? '';
      if (!RETRYABLE.has(code) || attempt >= MAX_ATTEMPTS) throw err;
      logger.warn({ code, attempt }, 'retrying transaction');
    } finally {
      conn.release();
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 20 + Math.random() * 30));
  }
}
