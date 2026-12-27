import type { RowDataPacket } from 'mysql2/promise';
import { config } from '../config.js';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { findNearbyRiders, getPositions } from '../riders/locations.js';
import type { NearbyRider } from '../riders/locations.js';
import type { Location } from '../validation.js';
import { createOffer, expireOffer } from './offers.js';
import { ORDER_POOL, riderPool } from './pools.js';
import type { Pool } from './pools.js';
import { enqueueDispatch } from './queue.js';
import { findCompanion, findSurge, waitingOrdersNear } from './surge.js';

/** A rider who declined or missed an order can get it again after this long. */
const REOFFER_AFTER_MS = 30_000;
/** Searches at the normal pace before an order that finds nobody is tried less often. */
const FAST_RETRIES = 60;
const SLOW_RETRY_SECONDS = 30;
/** In a surge, at most this many older orders are handled before the requested one. */
const SURGE_FIRST = 5;

/** Keeps riders with a free slot, in the same order. The slot is checked again under lock. */
async function withFreeSlot(riders: NearbyRider[]): Promise<NearbyRider[]> {
  if (riders.length === 0) return [];
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT id FROM riders WHERE id IN (?) AND active_orders + reserved_slots < capacity',
    [riders.map((r) => r.riderId)],
  );
  const free = new Set(rows.map((r) => r.id as string));
  return riders.filter((r) => free.has(r.riderId));
}

/** Offers the order to the nearest of these riders that still has room. */
async function offerToFirst(orderId: string, riders: NearbyRider[]): Promise<'done' | 'none'> {
  for (const rider of await withFreeSlot(riders)) {
    const result = await createOffer(orderId, rider.riderId, rider.distanceM);
    if (result !== 'rider_full') return 'done';
  }
  return 'none';
}

/**
 * Dispatches an order, plus others that should go before or with it. Each order always goes to
 * its own nearest free rider: surge and batching only change which order is handled first.
 *
 * - Surge: when more orders wait than nearby riders have room for, the oldest go first.
 * - Batching: once this order has an offer, a waiting order that fits the same trip goes next.
 *   Both leave from the same restaurant, so the same rider is normally nearest for both.
 */
export async function dispatchOrder(orderId: string): Promise<void> {
  const pickup = await loadPickup(orderId);
  if (!pickup) return;
  const surge = await findSurge(pickup.location, pickup.pool);
  const radii = surge ? [...config.DISPATCH_RADII_M, config.SURGE_RADIUS_M] : config.DISPATCH_RADII_M;
  for (const id of surge?.slice(0, SURGE_FIRST) ?? []) {
    if (id === orderId) break; // nobody else has waited longer
    await offerOrder(id, radii);
  }
  if (await offerOrder(orderId, radii)) {
    const companion = await findCompanion(orderId);
    if (companion) await offerOrder(companion, radii);
    return;
  }
  // Nobody is free. The recovery loop tries again at next_dispatch_at. Only this order is
  // put back: the others handled above have their own schedule.
  await pool.query(
    `UPDATE orders
     SET next_dispatch_at = NOW(3) + INTERVAL IF(failed_searches < ?, ?, ?) SECOND, failed_searches = failed_searches + 1
     WHERE id = ? AND status = 'READY' AND dispatch_status = 'SEARCHING'`,
    [FAST_RETRIES, config.DISPATCH_RETRY_SECONDS, SLOW_RETRY_SECONDS, orderId],
  );
}

type Pickup = { location: Location; pool: Pool };

async function loadPickup(orderId: string): Promise<Pickup | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT r.lat, r.lng, ${ORDER_POOL} AS pool FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
     JOIN users c ON c.id = o.customer_id JOIN users ru ON ru.id = r.id
     WHERE o.id = ? AND o.status = 'READY' AND o.dispatch_status = 'SEARCHING'`,
    [orderId],
  );
  return rows[0] ? { location: { lat: rows[0].lat, lng: rows[0].lng }, pool: rows[0].pool } : null;
}

/**
 * Offers a READY order to the nearest online rider with a free slot, widening the radius
 * until one is found. Riders who already declined or missed it are used only when nobody
 * else is left. Safe to run many times at once for the same order.
 * Returns whether the order now has an offer.
 */
async function offerOrder(orderId: string, radii: number[]): Promise<boolean> {
  const pickup = await loadPickup(orderId);
  if (!pickup) return false;

  const [offers] = await pool.query<RowDataPacket[]>(
    'SELECT rider_id, MAX(responded_at) AS last FROM rider_offers WHERE order_id = ? GROUP BY rider_id',
    [orderId],
  );
  const tried = new Map(offers.map((o) => [o.rider_id as string, o.last as Date]));

  let nearby: NearbyRider[] = [];
  for (const radius of radii) {
    nearby = await findNearbyRiders(pickup.location, radius, pickup.pool);
    const fresh = nearby.filter((r) => !tried.has(r.riderId));
    if ((await offerToFirst(orderId, fresh)) === 'done') return true;
  }
  const again = nearby.filter((r) => {
    const last = tried.get(r.riderId);
    return last && Date.now() - last.getTime() >= REOFFER_AFTER_MS;
  });
  return (await offerToFirst(orderId, again)) === 'done';
}

/** Tries the longest-waiting orders around a rider who has a free slot again. */
export async function dispatchNearRider(riderId: string): Promise<void> {
  const position = (await getPositions([riderId])).get(riderId);
  if (!position?.online) return;
  const reach = Math.max(...config.DISPATCH_RADII_M);
  const waiting = await waitingOrdersNear(position.location, reach, 10, await riderPool(riderId));
  if (waiting.length > 0) await enqueueDispatch(waiting);
}

/**
 * Finds work from MySQL alone: offers past their time, and waiting orders that are due.
 * This is the only place that retries, and it also covers lost jobs and crashed workers.
 */
export async function recoverDispatch(): Promise<void> {
  const [expired] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM rider_offers WHERE status = 'PENDING' AND expires_at <= NOW(3) - INTERVAL 1 SECOND
     ORDER BY expires_at LIMIT 200`,
  );
  for (const offer of expired) {
    // One bad row must not stop recovery for every other order.
    await expireOffer(offer.id).catch((err: unknown) => logger.error({ err, offer_id: offer.id }, 'could not expire offer'));
  }

  const [waiting] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM orders
     WHERE status = 'READY' AND dispatch_status = 'SEARCHING' AND (next_dispatch_at IS NULL OR next_dispatch_at <= NOW(3))
     ORDER BY ready_at LIMIT 200`,
  );
  if (waiting.length > 0) await enqueueDispatch(waiting.map((o) => o.id));
}
