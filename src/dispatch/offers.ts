import { randomUUID } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { distanceMetres } from '../geo.js';
import { lockOrder } from '../orders/lock.js';
import type { OrderRow } from '../orders/lock.js';
import { notifyOrder } from '../notifications/notify.js';
import { publishOrderChange, publishRiderOrders } from '../tracking/events.js';
import type { Location } from '../validation.js';
import { enqueueDispatch, enqueueExpiry, enqueueRiderFree } from './queue.js';
import { BATCH_DISTANCE_M } from './surge.js';

// Every transaction here locks the order, then the rider, then the offer, and checks
// everything again after locking. The rider counters change only in this file and in
// releaseRider() in orders/status.ts.

type OfferRow = {
  id: string;
  order_id: string;
  rider_id: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
  batch_id: string | null;
  expired: 0 | 1;
};

/**
 * Reserves a slot and creates an offer.
 * 'rider_full': try the next rider. 'order_taken': nothing left to do for this order.
 */
export async function createOffer(
  orderId: string,
  riderId: string,
  distanceM: number,
): Promise<'created' | 'rider_full' | 'order_taken'> {
  const offerId = randomUUID();
  const result = await withTransaction(async (conn) => {
    const order = await lockOrder(conn, orderId);
    if (order.status !== 'READY' || order.dispatch_status !== 'SEARCHING') return 'order_taken';

    const [riders] = await conn.query<RowDataPacket[]>(
      'SELECT active_orders + reserved_slots < capacity AS has_room FROM riders WHERE id = ? FOR UPDATE',
      [riderId],
    );
    if (!riders[0]?.has_room) return 'rider_full';

    const batchId = await joinBatch(conn, order, riderId);
    await conn.query('UPDATE riders SET reserved_slots = reserved_slots + 1 WHERE id = ?', [riderId]);
    await conn.query(
      `INSERT INTO rider_offers (id, order_id, rider_id, distance_m, batch_id, expires_at)
       VALUES (?, ?, ?, ?, ?, NOW(3) + INTERVAL ? SECOND)`,
      [offerId, orderId, riderId, Math.round(distanceM), batchId, config.OFFER_TTL_SECONDS],
    );
    await conn.query(
      "UPDATE orders SET dispatch_status = 'OFFERED', next_dispatch_at = NULL, version = version + 1 WHERE id = ?",
      [orderId],
    );
    return 'created';
  });
  if (result === 'created') {
    await enqueueExpiry(offerId);
    await publishOrderChange(orderId);
    await notifyOrder(orderId, 'OFFERED', riderId);
  }
  return result;
}

/**
 * Pairs this order with one the rider already has: same restaurant, not collected yet, and a
 * nearby address. The rider is locked, and offers change only while their rider is locked, so
 * updating the other offer here is safe.
 */
async function joinBatch(conn: PoolConnection, order: OrderRow, riderId: string): Promise<string | null> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT f.id, o.delivery_lat AS lat, o.delivery_lng AS lng, n.delivery_lat, n.delivery_lng
     FROM rider_offers f JOIN orders o ON o.id = f.order_id JOIN orders n ON n.id = ?
     WHERE f.rider_id = ? AND f.status IN ('PENDING', 'ACCEPTED') AND f.batch_id IS NULL
       AND o.status = 'READY' AND o.restaurant_id = ?
     ORDER BY f.created_at`,
    [order.id, riderId, order.restaurant_id],
  );
  const partner = rows.find(
    (r) => distanceMetres({ lat: r.lat, lng: r.lng }, { lat: r.delivery_lat, lng: r.delivery_lng }) <= BATCH_DISTANCE_M,
  );
  if (!partner) return null;
  const batchId = randomUUID();
  await conn.query('UPDATE rider_offers SET batch_id = ? WHERE id = ?', [batchId, partner.id]);
  return batchId;
}

/** A trip needs both orders, so when one offer ends the other is single again. Needs the rider lock. */
export async function endBatch(conn: PoolConnection, riderId: string, batchId: string | null) {
  if (!batchId) return;
  await conn.query('UPDATE rider_offers SET batch_id = NULL WHERE rider_id = ? AND batch_id = ?', [riderId, batchId]);
}

/** The offer's order never changes, so it can be read before taking locks. */
async function findOffer(offerId: string, riderId?: string): Promise<OfferRow> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM rider_offers WHERE id = ?', [offerId]);
  const offer = rows[0] as OfferRow | undefined;
  if (!offer) throw new AppError(404, 'NOT_FOUND', 'Offer not found');
  if (riderId && offer.rider_id !== riderId) throw new AppError(403, 'FORBIDDEN', 'This is not your offer');
  return offer;
}

/** Must run after lockOrder, which also makes NOW() here current: this query never waits long. */
async function lockRiderAndOffer(conn: PoolConnection, riderId: string, offerId: string): Promise<OfferRow> {
  await conn.query('SELECT id FROM riders WHERE id = ? FOR UPDATE', [riderId]);
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT id, order_id, rider_id, status, batch_id, expires_at <= NOW(3) AS expired FROM rider_offers WHERE id = ? FOR UPDATE',
    [offerId],
  );
  return rows[0] as OfferRow;
}

export async function acceptOffer(riderId: string, offerId: string) {
  const { order_id: orderId } = await findOffer(offerId, riderId);
  await withTransaction(async (conn) => {
    await lockOrder(conn, orderId);
    const offer = await lockRiderAndOffer(conn, riderId, offerId);
    if (offer.status === 'ACCEPTED') return; // a repeated request, already done
    // The clock decides, not the expiry job, which may be late.
    if (offer.status === 'EXPIRED' || (offer.status === 'PENDING' && offer.expired)) {
      throw new AppError(409, 'OFFER_EXPIRED', 'This offer has expired');
    }
    if (offer.status !== 'PENDING') {
      throw new AppError(409, 'OFFER_CLOSED', `This offer is already ${offer.status.toLowerCase()}`);
    }
    await conn.query("UPDATE rider_offers SET status = 'ACCEPTED', responded_at = NOW(3) WHERE id = ?", [offerId]);
    await conn.query(
      'UPDATE riders SET reserved_slots = reserved_slots - 1, active_orders = active_orders + 1 WHERE id = ?',
      [riderId],
    );
    await conn.query(
      "UPDATE orders SET rider_id = ?, dispatch_status = 'ASSIGNED', version = version + 1 WHERE id = ?",
      [riderId, orderId],
    );
  });
  await publishRiderOrders(riderId);
  await notifyOrder(orderId, 'RIDER_ASSIGNED');
  return { offer_id: offerId, order_id: orderId, status: 'ACCEPTED' as const };
}

/** Ends a pending offer, frees its slot and puts the order back in the search. */
async function closeOffer(conn: PoolConnection, offer: OfferRow, status: 'REJECTED' | 'EXPIRED') {
  await conn.query('UPDATE rider_offers SET status = ?, responded_at = NOW(3) WHERE id = ?', [status, offer.id]);
  await conn.query('UPDATE riders SET reserved_slots = reserved_slots - 1 WHERE id = ?', [offer.rider_id]);
  await endBatch(conn, offer.rider_id, offer.batch_id);
  await conn.query(
    "UPDATE orders SET dispatch_status = 'SEARCHING', next_dispatch_at = NULL, version = version + 1 WHERE id = ?",
    [offer.order_id],
  );
}

async function searchAgain(offer: { order_id: string; rider_id: string }) {
  await publishOrderChange(offer.order_id);
  await enqueueDispatch([offer.order_id]);
  await enqueueRiderFree(offer.rider_id);
  await notifyOrder(offer.order_id, 'OFFER_ENDED', offer.rider_id);
}

export async function rejectOffer(riderId: string, offerId: string) {
  const { order_id: orderId } = await findOffer(offerId, riderId);
  const closed = await withTransaction(async (conn) => {
    await lockOrder(conn, orderId);
    const offer = await lockRiderAndOffer(conn, riderId, offerId);
    if (offer.status === 'REJECTED') return false; // a repeated request, already done
    if (offer.status !== 'PENDING') {
      throw new AppError(409, 'OFFER_CLOSED', `This offer is already ${offer.status.toLowerCase()}`);
    }
    await closeOffer(conn, offer, 'REJECTED');
    return true;
  });
  if (closed) await searchAgain({ order_id: orderId, rider_id: riderId });
  return { offer_id: offerId, order_id: orderId, status: 'REJECTED' as const };
}

/** Expires an offer whose time is up. Does nothing if it was answered or still has time. */
export async function expireOffer(offerId: string): Promise<boolean> {
  const { order_id, rider_id } = await findOffer(offerId);
  const expired = await withTransaction(async (conn) => {
    await lockOrder(conn, order_id);
    const offer = await lockRiderAndOffer(conn, rider_id, offerId);
    if (offer.status !== 'PENDING' || !offer.expired) return false;
    await closeOffer(conn, offer, 'EXPIRED');
    return true;
  });
  if (expired) await searchAgain({ order_id, rider_id });
  return expired;
}

export async function listOffers(riderId: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id AS offer_id, order_id FROM rider_offers
     WHERE rider_id = ? AND status = 'PENDING' AND expires_at > NOW(3) ORDER BY created_at, id`,
    [riderId],
  );
  return rows.map(({ offer_id, order_id }) => ({ offer_id: offer_id as string, order_id: order_id as string }));
}

export type OfferDetails = {
  offer_id: string; order_id: string; expires_at: string; distance_m: number; shared_trip: boolean; items: number;
  total: number; pickup: { name: string; address: string; location: Location };
  delivery: { address: string | null; location: Location }; trip_m: number;
};

/** What the rider's screen needs to decide on an offer. */
export async function listOfferDetails(riderId: string): Promise<OfferDetails[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT f.id, f.order_id, f.expires_at, f.distance_m, f.batch_id, o.total, o.delivery_address, o.delivery_lat, o.delivery_lng,
            r.name, r.address, r.lat, r.lng, (SELECT SUM(quantity) FROM order_items i WHERE i.order_id = o.id) AS items
     FROM rider_offers f JOIN orders o ON o.id = f.order_id JOIN restaurants r ON r.id = o.restaurant_id
     WHERE f.rider_id = ? AND f.status = 'PENDING' AND f.expires_at > NOW(3) ORDER BY f.created_at, f.id`,
    [riderId],
  );
  return rows.map((r) => {
    const pickup = { lat: r.lat, lng: r.lng };
    const delivery = { lat: r.delivery_lat, lng: r.delivery_lng };
    return {
      offer_id: r.id, order_id: r.order_id, expires_at: r.expires_at.toISOString(), distance_m: r.distance_m,
      shared_trip: r.batch_id !== null, items: Number(r.items), total: r.total,
      pickup: { name: r.name, address: r.address, location: pickup },
      delivery: { address: r.delivery_address, location: delivery },
      trip_m: Math.round(distanceMetres(pickup, delivery)),
    };
  });
}
