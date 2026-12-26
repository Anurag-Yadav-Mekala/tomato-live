import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { logger } from './logger.js';
import { redis } from './redis.js';
import { onShutdown } from './shutdown.js';
import { closeSubscriber } from './tracking/events.js';
import { closeAllStreams } from './tracking/stream.js';

const server = createApp().listen(config.PORT, (err?: Error) => {
  if (err) throw err;
  logger.info({ port: config.PORT, eval_mode: config.EVAL_MODE }, 'api listening');
});

onShutdown(async () => {
  const stopped = new Promise((resolve) => server.close(resolve));
  closeAllStreams();
  await stopped;
  closeSubscriber();
  await Promise.all([pool.end(), redis.quit()]);
});
