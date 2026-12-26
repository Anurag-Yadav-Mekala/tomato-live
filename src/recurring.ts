import { logger } from './logger.js';

/**
 * Runs `task` every `ms`, waiting for each run to finish before timing the next, so
 * runs never overlap. A failure is logged and the next run still happens.
 * Returns a function that stops it and waits for a run in progress.
 */
export function runEvery(ms: number, name: string, task: () => Promise<unknown>) {
  const stopped = new AbortController();
  const loop = (async () => {
    while (!stopped.signal.aborted) {
      await task().catch((err: unknown) => logger.error({ err, task: name }, 'recurring task failed'));
      if (stopped.signal.aborted) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        stopped.signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
      });
    }
  })();
  return () => {
    stopped.abort();
    return loop;
  };
}
