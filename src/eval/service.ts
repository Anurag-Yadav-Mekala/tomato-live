import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { signToken } from '../auth/tokens.js';
import type { Role } from '../auth/tokens.js';
import { withTransaction } from '../db.js';
import { recordLocations } from '../riders/locations.js';
import { MAX_LATITUDE, locationSchema } from '../validation.js';
import type { Location } from '../validation.js';

const count = (max: number) => z.number().int().min(0).max(max).default(0);

export const evalActorsSchema = z.object({
  riders: count(1000),
  restaurants: count(200),
  customers: count(1000),
  near: locationSchema.default({ lat: 12.9716, lng: 77.5946 }),
  rider_capacity: z.number().int().min(1).max(20).default(2),
});

const actor = z.object({ id: z.uuid(), token: z.string() });
export const evalActorsResponse = z.object({
  riders: z.array(actor.extend({ capacity: z.number().int() })),
  restaurants: z.array(actor),
  customers: z.array(actor),
});

const RIDER_SPREAD_M = 1500;
const RESTAURANT_SPREAD_M = 1000;
const CUSTOMER_SPREAD_M = 3000;
const MENU = [
  { name: 'Veg Thali', price: 18_000 },
  { name: 'Paneer Biryani', price: 22_000 },
  { name: 'Masala Dosa', price: 9_000 },
];

/** A random point within `radiusM` metres of the centre. */
export function pointNear(centre: Location, radiusM: number): Location {
  const distance = radiusM * Math.sqrt(Math.random());
  const angle = Math.random() * 2 * Math.PI;
  const metresPerDegree = 111_320;
  // Degrees of longitude shrink towards the poles.
  const lngScale = Math.cos((centre.lat * Math.PI) / 180);
  const lat = centre.lat + (distance * Math.sin(angle)) / metresPerDegree;
  const lng = centre.lng + (distance * Math.cos(angle)) / (metresPerDegree * lngScale);
  return {
    lat: Number(Math.min(MAX_LATITUDE, Math.max(-MAX_LATITUDE, lat)).toFixed(6)),
    lng: Number((((lng + 540) % 360) - 180).toFixed(6)),
  };
}

/** Creates passwordless test actors. They are marked is_eval and hold only eval tokens. */
export async function createEvalActors(input: z.infer<typeof evalActorsSchema>) {
  const ids = (n: number) => Array.from({ length: n }, () => randomUUID());
  const riders = ids(input.riders);
  const restaurants = ids(input.restaurants);
  const customers = ids(input.customers);

  const users = (role: Role, list: string[]) =>
    list.map((id, i) => [id, role, `Eval ${role} ${i + 1}`, true]);
  const userRows = [
    ...users('rider', riders),
    ...users('restaurant', restaurants),
    ...users('customer', customers),
  ];

  await withTransaction(async (conn) => {
    const insert = async (into: string, rows: unknown[][]) => {
      if (rows.length > 0) await conn.query(`INSERT INTO ${into} VALUES ?`, [rows]);
    };
    await insert('users (id, role, name, is_eval)', userRows);
    await insert('riders (id, capacity)', riders.map((id) => [id, input.rider_capacity]));
    await insert(
      'restaurants (id, name, address, lat, lng)',
      restaurants.map((id, i) => {
        const p = pointNear(input.near, RESTAURANT_SPREAD_M);
        return [id, `Eval restaurant ${i + 1}`, 'Evaluation address', p.lat, p.lng];
      }),
    );
    await insert(
      'menu_items (id, restaurant_id, name, price)',
      restaurants.flatMap((id) => MENU.map((item) => [randomUUID(), id, item.name, item.price])),
    );
    await insert(
      'customers (id, address, lat, lng)',
      customers.map((id) => {
        const p = pointNear(input.near, CUSTOMER_SPREAD_M);
        return [id, 'Evaluation address', p.lat, p.lng];
      }),
    );
  });

  // Riders start online. Like any rider, they go offline unless they keep sending pings.
  await recordLocations(riders.map((id) => ({ riderId: id, location: pointNear(input.near, RIDER_SPREAD_M) })), 'test');

  const issue = (role: Role) => (id: string) => ({ id, token: signToken({ id, role, isEval: true }) });
  return {
    riders: riders.map((id) => ({ ...issue('rider')(id), capacity: input.rider_capacity })),
    restaurants: restaurants.map(issue('restaurant')),
    customers: customers.map(issue('customer')),
  };
}
