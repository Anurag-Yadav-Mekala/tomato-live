import mysql from 'mysql2/promise';
import { config } from '../src/config.js';
import { connectionOptions, pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { redis } from '../src/redis.js';

/** Starts every run from an empty test database and an empty Redis database. */
export default async function setup() {
  const redisDb = new URL(config.REDIS_URL).pathname;
  if (!config.DB_NAME.endsWith('_test') || redisDb === '/0' || redisDb.length < 2) {
    throw new Error('Refusing to clear anything but the test databases');
  }
  const { database, ...server } = connectionOptions;
  const conn = await mysql.createConnection(server);
  await conn.query('DROP DATABASE IF EXISTS ??', [database]);
  await conn.query('CREATE DATABASE ??', [database]);
  await conn.end();
  await redis.flushdb();
  await migrate();
  await Promise.all([pool.end(), redis.quit()]);
}
