import { Queue } from 'bullmq';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { redis } from '../redis.js';

export const QUEUE_NAME = 'dispatch';

/**
 * Jobs only say "look at this now". MySQL decides what is true, so running a job twice
 * or losing one is harmless.
 */
export const dispatchQueue = new Queue(QUEUE_NAME, {
  connection: redis,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 500 },
    removeOnComplete: true,
    removeOnFail: { age: 24 * 3600, count: 1000 },
  },
});

/** At most one running and one waiting job per id, however often it is added. */
const once = (id: string) => ({ deduplication: { id, keepLastIfActive: true } });

/** A failed enqueue must not fail the request that already committed: recovery finds the work. */
async function enqueue(what: string, add: () => Promise<unknown>) {
  try {
    await add();
  } catch (err) {
    logger.error({ err, job: what }, 'could not enqueue job');
  }
}

/** Find a rider for each of these orders. */
export const enqueueDispatch = (orderIds: string[]) =>
  enqueue('dispatch', () =>
    dispatchQueue.addBulk(
      orderIds.map((orderId) => ({ name: 'dispatch', data: { orderId }, opts: once(`dispatch-${orderId}`) })),
    ),
  );

/** Expire this offer when its time is up. */
export const enqueueExpiry = (offerId: string) =>
  enqueue('expire-offer', () =>
    dispatchQueue.add('expire-offer', { offerId }, { delay: config.OFFER_TTL_SECONDS * 1000 + 50 }),
  );

/** This rider has a free slot again, so try the orders waiting near them. */
export const enqueueRiderFree = (riderId: string) =>
  enqueue('rider-free', () => dispatchQueue.add('rider-free', { riderId }, once(`rider-free-${riderId}`)));
