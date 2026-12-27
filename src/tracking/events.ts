import { Redis } from 'ioredis';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { redis } from '../redis.js';
import { loadCarriedOrders } from './route.js';

// Tracking messages carry no data, only "this changed". Readers load the current state themselves,
// so a late, repeated or lost message can never show something old as new.

export const orderChannel = (orderId: string) => `order:${orderId}`;
export const riderChannel = (riderId: string) => `rider:${riderId}`;

/** Call only after the change is committed. Tracking also refreshes on a timer, so failing is safe. */
export async function publishOrderChange(orderId: string) {
  try {
    await redis.publish(orderChannel(orderId), '');
  } catch (err) {
    logger.error({ err, order_id: orderId }, 'could not publish order change');
  }
}

/** A rider's orders share one route, so a change to one can move the ETA of the others. */
export async function publishRiderOrders(riderId: string) {
  for (const { id } of await loadCarriedOrders(riderId)) await publishOrderChange(id);
}

// One Redis connection per process receives everything and passes it on to local listeners.
type Listener = (message: string) => void;
let subscriber: Redis | undefined;
const listeners = new Map<string, Set<Listener>>();

function getSubscriber(): Redis {
  if (!subscriber) {
    subscriber = new Redis(config.REDIS_URL);
    subscriber.on('error', (err: Error) => logger.error({ err: err.message }, 'subscriber redis error'));
    subscriber.on('message', (channel: string, message: string) => {
      for (const listener of listeners.get(channel) ?? []) listener(message);
    });
  }
  return subscriber;
}

/** Returns a function that removes the listener. */
export async function subscribe(channel: string, listener: Listener): Promise<() => void> {
  const set = listeners.get(channel) ?? new Set();
  listeners.set(channel, set.add(listener));
  const remove = () => {
    if (!set.delete(listener) || set.size > 0 || listeners.get(channel) !== set) return;
    listeners.delete(channel);
    getSubscriber().unsubscribe(channel).catch(() => {}); // a closed connection has no subscriptions
  };
  try {
    // Repeated for every listener: Redis ignores duplicates, and each caller then knows it is active.
    await getSubscriber().subscribe(channel);
  } catch (err) {
    remove();
    throw err;
  }
  return remove;
}

export const listenerCount = () => listeners.size;

export function closeSubscriber() {
  subscriber?.disconnect();
  subscriber = undefined;
}
