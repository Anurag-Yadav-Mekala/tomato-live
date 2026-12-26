import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../db.js';
import { distanceMetres, travelSeconds } from '../geo.js';
import type { Location } from '../validation.js';

export type CarriedOrder = { id: string; pickup: Location; delivery: Location; picked_up: boolean };
export type Stop = { type: 'pickup' | 'delivery'; order_id: string; location: Location; seconds: number };

/**
 * The order in which a rider visits their stops: always the nearest one they can do next.
 * Food must be collected before it is delivered. `seconds` is the travel time from now.
 */
export function planRoute(start: Location, orders: CarriedOrder[]): Stop[] {
  const waiting: Omit<Stop, 'seconds'>[] = orders.map((o) =>
    o.picked_up
      ? { type: 'delivery', order_id: o.id, location: o.delivery }
      : { type: 'pickup', order_id: o.id, location: o.pickup },
  );
  const route: Stop[] = [];
  let position = start;
  let seconds = 0;
  while (waiting.length > 0) {
    const distances = waiting.map((stop) => distanceMetres(position, stop.location));
    const [next] = waiting.splice(distances.indexOf(Math.min(...distances)), 1);
    seconds += travelSeconds(position, next!.location);
    position = next!.location;
    route.push({ ...next!, seconds: Math.round(seconds) });
    if (next!.type === 'pickup') {
      const order = orders.find((o) => o.id === next!.order_id)!;
      waiting.push({ type: 'delivery', order_id: order.id, location: order.delivery });
    }
  }
  return route;
}

/** Everything a rider still has to collect or deliver. */
export async function loadCarriedOrders(riderId: string): Promise<CarriedOrder[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT o.id, o.status, o.delivery_lat, o.delivery_lng, r.lat, r.lng
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.rider_id = ? AND o.status IN ('READY', 'PICKED_UP') ORDER BY o.ready_at, o.id`,
    [riderId],
  );
  return rows.map((row) => ({
    id: row.id,
    pickup: { lat: row.lat, lng: row.lng },
    delivery: { lat: row.delivery_lat, lng: row.delivery_lng },
    picked_up: row.status === 'PICKED_UP',
  }));
}
