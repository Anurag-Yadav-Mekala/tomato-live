import { logger } from './logger.js';

/** Runs `close` once on Ctrl+C or `docker stop`, and gives up after 10 seconds. */
export function onShutdown(close: () => Promise<void>) {
  let closing = false;
  const handler = async (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down');
    setTimeout(() => process.exit(1), 10_000).unref();
    try {
      await close();
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'shutdown failed');
      process.exit(1);
    }
  };
  process.on('SIGINT', handler);
  process.on('SIGTERM', handler);
}
