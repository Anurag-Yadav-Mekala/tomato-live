import { pool } from './db.js';
import { logger } from './logger.js';
import { redis } from './redis.js';
import { onShutdown } from './shutdown.js';

// Background process. The dispatch queue consumer is added in the dispatch phase.
await Promise.all([pool.query('SELECT 1'), redis.ping()]);
logger.info('worker started');

onShutdown(async () => {
  await Promise.all([pool.end(), redis.quit()]);
});
