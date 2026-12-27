import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../db.js';
import { distanceMetres } from '../geo.js';
import { findNearbyRiders } from '../riders/locations.js';
import type { Location } from '../validation.js';
import { ORDER_POOL } from './pools.js';
import type { Pool } from './pools.js';

const METRES_PER_DEGREE = 111_195;
/** Demand and supply are compared within this distance. */
const SURGE_AREA_M = 3_000;
/** A quiet area with one or two waiting orders is not a surge. */
const MIN_WAITING = 3;

/**
 * READY orders without a rider whose restaurant is in the square around a point, oldest first.
 * Only orders that riders of this pool may take.
 */
export async function waitingOrdersNear(centre: Location, radiusM: number, limit: number, riders: Pool): Promise<string[]> {
  const dLat = radiusM / METRES_PER_DEGREE;
  const dLng = dLat / Math.cos((centre.lat * Math.PI) / 180);
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT o.id FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
     JOIN users c ON c.id = o.customer_id JOIN users ru ON ru.id = r.id
     WHERE o.status = 'READY' AND o.dispatch_status = 'SEARCHING'
       AND r.lat BETWEEN ? AND ? AND r.lng BETWEEN ? AND ? AND (? = 'any' OR ${ORDER_POOL} IN (?, 'any'))
     ORDER BY o.ready_at, o.id LIMIT ?`,
    [centre.lat - dLat, centre.lat + dLat, centre.lng - dLng, centre.lng + dLng, riders, riders, limit],
  );
  return rows.map((r) => r.id as string);
}

async function freeSlots(riderIds: string[]): Promise<number> {
  if (riderIds.length === 0) return 0;
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT COALESCE(SUM(capacity - active_orders - reserved_slots), 0) AS n FROM riders WHERE id IN (?)',
    [riderIds],
  );
  return rows[0]!.n;
}

/**
 * A surge is when more orders wait around a restaurant than nearby riders have free slots.
 * Returns the waiting orders, oldest first, or null when there is no surge.
 */
export async function findSurge(centre: Location, order: Pool): Promise<string[] | null> {
  const waiting = await waitingOrdersNear(centre, SURGE_AREA_M, 50, order);
  if (waiting.length < MIN_WAITING) return null;
  const riders = await findNearbyRiders(centre, SURGE_AREA_M, order);
  return waiting.length > (await freeSlots(riders.map((r) => r.riderId))) ? waiting : null;
}

/** Two drops this close can share one trip from the same restaurant. */
export const BATCH_DISTANCE_M = 2_000;

/** The longest-waiting order that could travel with this one: same restaurant, nearby address. */
export async function findCompanion(orderId: string): Promise<string | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT w.id, w.delivery_lat AS lat, w.delivery_lng AS lng, o.delivery_lat, o.delivery_lng
     FROM orders o JOIN orders w ON w.restaurant_id = o.restaurant_id AND w.id <> o.id
     WHERE o.id = ? AND w.status = 'READY' AND w.dispatch_status = 'SEARCHING'
     ORDER BY w.ready_at, w.id LIMIT 20`,
    [orderId],
  );
  const match = rows.find(
    (r) => distanceMetres({ lat: r.lat, lng: r.lng }, { lat: r.delivery_lat, lng: r.delivery_lng }) <= BATCH_DISTANCE_M,
  );
  return match?.id ?? null;
}
