import { readFile, readdir } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import type { RowDataPacket } from 'mysql2/promise';
import { connectionOptions } from './db.js';
import { logger } from './logger.js';

const directory = new URL('../migrations/', import.meta.url);

/** Applies new files from /migrations in name order. Returns the names it applied. */
export async function migrate(): Promise<string[]> {
  const conn = await mysql.createConnection({ ...connectionOptions, multipleStatements: true });
  try {
    // Only one process migrates at a time.
    const [lock] = await conn.query<RowDataPacket[]>(
      "SELECT GET_LOCK(CONCAT('migrate:', DATABASE()), 30) AS ok",
    );
    if (lock[0]?.ok !== 1) throw new Error('Could not get the migration lock');

    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(190) PRIMARY KEY,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3))`);
    const [rows] = await conn.query<RowDataPacket[]>('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((r) => r.name as string));

    const applied: string[] = [];
    for (const name of (await readdir(directory)).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await conn.query(await readFile(new URL(name, directory), 'utf8'));
      await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
      applied.push(name);
    }
    return applied;
  } finally {
    await conn.end(); // also releases the lock
  }
}

if (import.meta.main) {
  const { pool } = await import('./db.js');
  const { redis } = await import('./redis.js');
  const { seedAdmin } = await import('./auth/service.js');
  const { seedDemo } = await import('./demo/seed.js');
  const applied = await migrate();
  await seedAdmin();
  await seedDemo();
  logger.info({ applied }, 'migrations complete');
  // The seeds load modules that open Redis, which would keep this process running.
  await Promise.all([pool.end(), redis.quit()]);
}
