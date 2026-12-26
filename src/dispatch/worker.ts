import { Worker } from 'bullmq';
import type { Job } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { runEvery } from '../recurring.js';
import { dispatchNearRider, dispatchOrder, recoverDispatch } from './dispatcher.js';
import { expireOffer } from './offers.js';
import { QUEUE_NAME } from './queue.js';

async function process(job: Job) {
  switch (job.name) {
    case 'dispatch':
      return dispatchOrder(job.data.orderId);
    case 'expire-offer':
      return expireOffer(job.data.offerId);
    case 'rider-free':
      return dispatchNearRider(job.data.riderId);
    default:
      throw new Error(`Unknown job ${job.name}`);
  }
}

/** Starts the queue consumer and the recovery loop. Returns a function that stops both. */
export async function startDispatchWorker() {
  // BullMQ's blocking reads need a connection that retries forever.
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  connection.on('error', (err: Error) => logger.error({ err: err.message }, 'worker redis error'));
  const worker = new Worker(QUEUE_NAME, process, {
    connection,
    concurrency: 10,
    // A crashed worker's jobs are picked up again after about 10 seconds.
    lockDuration: 10_000,
    stalledInterval: 5_000,
  });
  worker.on('failed', (job, err) => logger.error({ err, job: job?.name, data: job?.data }, 'job failed'));
  worker.on('error', (err) => logger.error({ err: err.message }, 'worker error'));
  await worker.waitUntilReady();
  const stopRecovery = runEvery(1_000, 'dispatch recovery', recoverDispatch);

  return async () => {
    await Promise.all([stopRecovery(), worker.close()]);
    connection.disconnect();
  };
}
