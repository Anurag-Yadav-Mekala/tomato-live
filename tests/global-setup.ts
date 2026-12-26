import { pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';

export default async function setup() {
  await migrate();
  await pool.end();
}
