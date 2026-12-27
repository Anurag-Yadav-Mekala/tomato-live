import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../db.js';

/**
 * Who may work with whom. Evaluation actors ('test') and seeded demo accounts ('live') never
 * meet, so somebody trying the demo cannot disturb an automated test. Accounts that people
 * register themselves ('any') work with both.
 */
export type Pool = 'test' | 'live' | 'any';

export const poolOf = (user: { isEval: boolean; isDemo?: boolean }): Pool =>
  user.isEval ? 'test' : user.isDemo ? 'live' : 'any';

/** An order's pool, in a query where `c` is its customer's user row and `ru` its restaurant's. */
export const ORDER_POOL = `CASE WHEN c.is_eval OR ru.is_eval THEN 'test' WHEN c.is_demo OR ru.is_demo THEN 'live' ELSE 'any' END`;

export async function riderPool(riderId: string): Promise<Pool> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT is_eval, is_demo FROM users WHERE id = ?', [riderId]);
  return poolOf({ isEval: Boolean(rows[0]?.is_eval), isDemo: Boolean(rows[0]?.is_demo) });
}
