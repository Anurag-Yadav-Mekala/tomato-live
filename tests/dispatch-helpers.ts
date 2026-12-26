import type { RowDataPacket } from 'mysql2/promise';
import { expect } from 'vitest';
import { pool } from '../src/db.js';
import { recordLocations } from '../src/riders/locations.js';
import type { Actor } from './helpers.js';
import { createActors, get, pay, placeOrder, post, setStatus } from './helpers.js';

/** Each test works in its own part of the world, so riders never mix. */
export const somewhere = () => ({ lat: Math.random() * 120 - 60, lng: Math.random() * 340 - 170 });

const sceneRiders = new Set<string>();

/** A restaurant with riders at the given distances (metres) north of it. */
export async function scene(distances: number[], capacity = 2) {
  const actors = await createActors({
    riders: distances.length,
    restaurants: 1,
    customers: 1,
    near: somewhere(),
    rider_capacity: capacity,
  });
  for (const rider of actors.riders) sceneRiders.add(rider.id);
  const restaurant = actors.restaurants[0]!;
  const customer = actors.customers[0]!;
  const [rows] = await pool.query<RowDataPacket[]>('SELECT lat, lng FROM restaurants WHERE id = ?', [restaurant.id]);
  const { lat, lng } = rows[0]!;
  await recordLocations(
    actors.riders.map((r, i) => ({ riderId: r.id, location: { lat: lat + distances[i]! / 111_195, lng } })),
  );
  const readyOrder = async (): Promise<string> => {
    const { id } = (await placeOrder(customer, { restaurant_id: restaurant.id }).expect(201)).body;
    await pay(id);
    await setStatus(id, restaurant.token, 'ACCEPTED').expect(200);
    await setStatus(id, restaurant.token, 'READY').expect(200);
    return id;
  };
  return { riders: actors.riders, restaurant, customer, readyOrder };
}

export const offersOf = async (rider: Actor): Promise<{ offer_id: string; order_id: string }[]> =>
  (await get(`/api/riders/${rider.id}/offers`, rider.token).expect(200)).body.offers;

export const answer = (rider: Actor, offerId: string, action: 'accept' | 'reject' = 'accept') =>
  post(`/api/riders/${rider.id}/offers/${offerId}/${action}`, rider.token);

/**
 * Counters must equal what the offers and orders say, for every rider made by scene().
 * Other test files write rows directly, so their riders do not follow the rules.
 */
export async function expectConsistent() {
  if (sceneRiders.size === 0) return;
  const [bad] = await pool.query<RowDataPacket[]>(`
    SELECT * FROM (
      SELECT r.id, r.capacity, r.active_orders, r.reserved_slots,
        (SELECT COUNT(*) FROM orders o WHERE o.rider_id = r.id AND o.status IN ('READY','PICKED_UP')) AS real_active,
        (SELECT COUNT(*) FROM rider_offers f WHERE f.rider_id = r.id AND f.status = 'PENDING') AS real_reserved
      FROM riders r WHERE r.id IN (?)) x
    WHERE active_orders <> real_active OR reserved_slots <> real_reserved OR active_orders + reserved_slots > capacity`, [[...sceneRiders]]);
  expect(bad).toEqual([]);
  const [double] = await pool.query<RowDataPacket[]>(
    `SELECT order_id FROM rider_offers WHERE status IN ('PENDING','ACCEPTED') GROUP BY order_id HAVING COUNT(*) > 1`,
  );
  expect(double).toEqual([]);
}
