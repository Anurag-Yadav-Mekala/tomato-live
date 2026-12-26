import { pool } from './db.js';
import { logger } from './logger.js';
import { runEvery } from './recurring.js';
import { redis } from './redis.js';
import { purgeOldPositions } from './riders/locations.js';
import { onShutdown } from './shutdown.js';

// Background process. The dispatch queue consumer is added in the dispatch phase.
await Promise.all([pool.query('SELECT 1'), redis.ping()]);
const stopPurge = runEvery(60_000, 'purge old positions', purgeOldPositions);
logger.info('worker started');

onShutdown(async () => {
  await stopPurge();
  await Promise.all([pool.end(), redis.quit()]);
});
