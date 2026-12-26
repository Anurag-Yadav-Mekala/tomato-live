import { pool } from './db.js';
import { startDispatchWorker } from './dispatch/worker.js';
import { logger } from './logger.js';
import { runEvery } from './recurring.js';
import { redis } from './redis.js';
import { purgeOldPositions } from './riders/locations.js';
import { onShutdown } from './shutdown.js';

// The background process: dispatch, offer expiry, recovery and cleanup.
const stopDispatch = await startDispatchWorker();
const stopPurge = runEvery(60_000, 'purge old positions', purgeOldPositions);
logger.info('worker started');

onShutdown(async () => {
  await Promise.all([stopDispatch(), stopPurge()]);
  await Promise.all([pool.end(), redis.quit()]);
});
