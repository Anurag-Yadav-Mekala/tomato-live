import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import type { Actor } from './helpers.js';
import { adminToken, app, closeAll, createActors, get, placeOrder, post, row, setStatus } from './helpers.js';

let customer: Actor;
let otherCustomer: Actor;
let restaurant: Actor;
let otherRestaurant: Actor;
let rider: Actor;
let otherRider: Actor;
let menu: { id: string; name: string; price: number }[];

beforeAll(async () => {
  const actors = await createActors({ riders: 2, restaurants: 2, customers: 2 });
  [customer, otherCustomer] = actors.customers as [Actor, Actor];
  [restaurant, otherRestaurant] = actors.restaurants as [Actor, Actor];
  [rider, otherRider] = actors.riders as [Actor, Actor];
  menu = (await request(app).get(`/api/restaurants/${restaurant.id}/menu`)).body.items;
});
afterAll(closeAll);

const order = (body: object = {}) => ({
  restaurant_id: restaurant.id,
  items: [{ menu_item_id: menu[0]!.id, quantity: 2 }],
  ...body,
});

async function newOrder(): Promise<string> {
  return (await placeOrder(customer, order()).expect(201)).body.id;
}

// Payment and dispatch arrive in later phases, so these write the same rows directly.
async function pay(orderId: string) {
  await pool.query("UPDATE orders SET payment_status = 'PAID' WHERE id = ?", [orderId]);
  await pool.query('INSERT INTO payments (order_id, amount, event_id) SELECT id, total, id FROM orders WHERE id = ?', [
    orderId,
  ]);
}
async function readyOrder() {
  const id = await newOrder();
  await pay(id);
  await setStatus(id, restaurant.token, 'ACCEPTED').expect(200);
  await setStatus(id, restaurant.token, 'READY').expect(200);
  return id;
}
async function assign(orderId: string) {
  await pool.query("UPDATE orders SET rider_id = ?, dispatch_status = 'ASSIGNED' WHERE id = ?", [rider.id, orderId]);
  await pool.query('UPDATE riders SET active_orders = active_orders + 1 WHERE id = ?', [rider.id]);
}
const load = () => row('SELECT active_orders, reserved_slots FROM riders WHERE id = ?', [rider.id]);

describe('creating orders', () => {
  it('prices from the menu and ignores a client total', async () => {
    const res = await placeOrder(
      customer,
      order({ items: menu.map((m) => ({ menu_item_id: m.id, quantity: 3 })), total: 1 }),
    ).expect(201);
    expect(res.body).toMatchObject({
      status: 'PLACED',
      payment_status: 'PENDING',
      dispatch_status: 'NONE',
      total: menu.reduce((sum, m) => sum + m.price * 3, 0),
      customer_id: customer.id,
      rider_id: null,
    });
    expect(res.body.items).toHaveLength(3);
    expect(new Date(res.body.promised_at).getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);
  });

  it('keeps the original price when the menu changes later', async () => {
    const item = (await post(`/api/restaurants/${restaurant.id}/menu`, restaurant.token, { name: 'Tea', price: 1000 }))
      .body;
    const placed = await placeOrder(customer, order({ items: [{ menu_item_id: item.id }] })).expect(201);
    const change = (body: object) =>
      request(app)
        .patch(`/api/restaurants/${restaurant.id}/menu/${item.id}`)
        .set('Authorization', `Bearer ${restaurant.token}`)
        .send(body)
        .expect(200);
    await change({ price: 9000, is_available: false });
    const after = await get(`/api/orders/${placed.body.id}`, customer.token).expect(200);
    expect(after.body.total).toBe(1000);
    expect(after.body.items[0].unit_price).toBe(1000);
    await placeOrder(customer, order({ items: [{ menu_item_id: item.id }] })).expect(409);
  });

  it('rejects bad requests', async () => {
    const code = async (body: object) => (await placeOrder(customer, body).expect(400)).body.error.code;
    expect(await code({})).toBe('VALIDATION_ERROR');
    expect(await code(order({ items: [] }))).toBe('VALIDATION_ERROR');
    expect(await code(order({ items: [{ menu_item_id: menu[0]!.id, quantity: 0 }] }))).toBe('VALIDATION_ERROR');
    expect(await code(order({ items: [{ menu_item_id: randomUUID() }] }))).toBe('UNKNOWN_ITEM');
    expect(await code(order({ restaurant_id: otherRestaurant.id }))).toBe('UNKNOWN_ITEM');
    await placeOrder(customer, order({ restaurant_id: randomUUID() })).expect(404);
    await post('/api/orders', restaurant.token, order()).set('Idempotency-Key', 'k').expect(403);
    const noKey = await post('/api/orders', customer.token, order()).expect(400);
    expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('lets only eval customers leave out items', async () => {
    const res = await placeOrder(customer, { restaurant_id: restaurant.id }).expect(201);
    expect(res.body.items).toHaveLength(1);

    const real = await request(app)
      .post('/api/auth/register')
      .send({ role: 'customer', name: 'Real', email: `${randomUUID()}@example.test`, password: 'correct horse' })
      .expect(201);
    const realCustomer = { id: real.body.user.id, token: real.body.token };
    const noItems = await placeOrder(realCustomer, { restaurant_id: restaurant.id }).expect(400);
    expect(noItems.body.error.details[0].path).toBe('items');
    const noAddress = await placeOrder(realCustomer, order()).expect(400);
    expect(noAddress.body.error.details[0].path).toBe('delivery');
    await placeOrder(realCustomer, order({ delivery: { location: { lat: 12.97, lng: 77.6 } } })).expect(201);
  });
});

describe('idempotency', () => {
  it('returns the original order for a repeat, and 409 for a different body', async () => {
    const key = randomUUID();
    const first = await placeOrder(customer, order(), key).expect(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    const again = await placeOrder(customer, order(), key).expect(201);
    expect(again.body).toEqual(first.body);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const conflict = await placeOrder(customer, order({ items: [{ menu_item_id: menu[1]!.id }] }), key).expect(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    // Another customer's identical key is unrelated.
    const other = await placeOrder(otherCustomer, order(), key).expect(201);
    expect(other.body.id).not.toBe(first.body.id);
  });

  it('creates one order for 20 simultaneous requests', async () => {
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 20 }, () => placeOrder(customer, order(), key)));
    expect(results.map((r) => r.status)).toEqual(Array(20).fill(201));
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(results.filter((r) => !r.headers['idempotent-replayed'])).toHaveLength(1);
  });

  it('lets a key be used again after a failed attempt', async () => {
    const key = randomUUID();
    await placeOrder(customer, order({ items: [{ menu_item_id: randomUUID() }] }), key).expect(400);
    await placeOrder(customer, order(), key).expect(201);
  });
});

describe('status changes', () => {
  beforeEach(() => pool.query('UPDATE riders SET active_orders = 0, reserved_slots = 0 WHERE id = ?', [rider.id]));

  it('runs the whole lifecycle and frees the rider slot', async () => {
    const id = await newOrder();
    const unpaid = await setStatus(id, restaurant.token, 'ACCEPTED').expect(409);
    expect(unpaid.body.error.code).toBe('PAYMENT_REQUIRED');
    await pay(id);
    await setStatus(id, restaurant.token, 'ACCEPTED').expect(200);
    const ready = await setStatus(id, restaurant.token, 'READY').expect(200);
    expect(ready.body.dispatch_status).toBe('SEARCHING');
    const noRider = await setStatus(id, adminToken, 'PICKED_UP').expect(409);
    expect(noRider.body.error.code).toBe('NO_RIDER_ASSIGNED');
    await assign(id);
    await setStatus(id, otherRider.token, 'PICKED_UP').expect(403);
    await setStatus(id, rider.token, 'PICKED_UP').expect(200);
    const done = await setStatus(id, rider.token, 'DELIVERED').expect(200);
    expect(done.body.history.map((h: { to: string }) => h.to)).toEqual([
      'PLACED',
      'ACCEPTED',
      'READY',
      'PICKED_UP',
      'DELIVERED',
    ]);
    expect(await load()).toEqual({ active_orders: 0, reserved_slots: 0 });
  });

  it('rejects illegal moves with 409, whoever asks', async () => {
    const id = await newOrder();
    await pay(id);
    for (const status of ['PLACED', 'READY', 'PICKED_UP', 'DELIVERED']) {
      for (const token of [customer.token, restaurant.token, adminToken]) {
        const res = await setStatus(id, token, status).expect(409);
        expect(res.body.error.code).toBe('ILLEGAL_TRANSITION');
      }
    }
    await setStatus(id, customer.token, 'ACCEPTED').expect(403);
    await setStatus(id, restaurant.token, 'EATEN').expect(400);
    await setStatus(randomUUID(), adminToken, 'ACCEPTED').expect(404);
  });

  it('applies one of many simultaneous identical changes', async () => {
    const id = await newOrder();
    await pay(id);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => setStatus(id, restaurant.token, 'ACCEPTED')),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, ...Array(7).fill(409)]);
  });
});

describe('cancellation', () => {
  beforeEach(() => pool.query('UPDATE riders SET active_orders = 0, reserved_slots = 0 WHERE id = ?', [rider.id]));

  it('refunds a paid order and is final', async () => {
    const id = await newOrder();
    await pay(id);
    const res = await setStatus(id, customer.token, 'CANCELLED').expect(200);
    expect(res.body.payment_status).toBe('REFUNDED');
    expect((await row('SELECT refunded_at FROM payments WHERE order_id = ?', [id])).refunded_at).not.toBeNull();
    await setStatus(id, restaurant.token, 'ACCEPTED').expect(409);
  });

  it('stops customers at READY and everyone after pickup', async () => {
    const id = await readyOrder();
    await setStatus(id, customer.token, 'CANCELLED').expect(403);
    await assign(id);
    await setStatus(id, rider.token, 'PICKED_UP').expect(200);
    for (const token of [customer.token, restaurant.token, adminToken]) {
      await setStatus(id, token, 'CANCELLED').expect(409);
    }
  });

  it('frees an assigned slot exactly once under simultaneous cancels', async () => {
    const id = await readyOrder();
    await assign(id);
    await pool.query('UPDATE riders SET active_orders = 2 WHERE id = ?', [rider.id]);
    const results = await Promise.all(
      [restaurant.token, adminToken, restaurant.token, adminToken].map((t) => setStatus(id, t, 'CANCELLED')),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect((await load()).active_orders).toBe(1);
  });

  it('withdraws a pending offer and frees its reservation', async () => {
    const id = await readyOrder();
    const offerId = randomUUID();
    await pool.query('INSERT INTO rider_offers SET ?', [
      { id: offerId, order_id: id, rider_id: rider.id, round: 1, distance_m: 5, expires_at: new Date(Date.now() + 30_000) },
    ]);
    await pool.query('UPDATE riders SET reserved_slots = 1 WHERE id = ?', [rider.id]);
    await setStatus(id, restaurant.token, 'CANCELLED').expect(200);
    expect(await load()).toEqual({ active_orders: 0, reserved_slots: 0 });
    expect((await row('SELECT status FROM rider_offers WHERE id = ?', [offerId])).status).toBe('CANCELLED');
  });

  it('lets either pickup or cancellation win, never both', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await readyOrder();
      await assign(id);
      const [pickup, cancel] = await Promise.all([
        setStatus(id, rider.token, 'PICKED_UP'),
        setStatus(id, restaurant.token, 'CANCELLED'),
      ]);
      expect([pickup.status, cancel.status].sort()).toEqual([200, 409]);
      expect((await load()).active_orders).toBe(pickup.status === 200 ? 1 : 0);
      if (pickup.status === 200) await setStatus(id, rider.token, 'DELIVERED').expect(200);
    }
  });
});

describe('reading orders', () => {
  it('shows an order to its participants only', async () => {
    const id = await newOrder();
    for (const token of [customer.token, restaurant.token, adminToken]) {
      await get(`/api/orders/${id}`, token).expect(200);
    }
    for (const actor of [otherCustomer, otherRestaurant, rider]) {
      await get(`/api/orders/${id}`, actor.token).expect(403);
      await setStatus(id, actor.token, 'CANCELLED').expect(403);
    }
    await request(app).get(`/api/orders/${id}`).expect(401);
    await get(`/api/orders/${randomUUID()}`, customer.token).expect(404);
    await get('/api/orders/not-an-id', customer.token).expect(404);
  });

  it('lists only your own orders, with a status filter', async () => {
    const id = await newOrder();
    await placeOrder(otherCustomer, order()).expect(201);
    const mine = await get('/api/orders?status=PLACED&limit=200', customer.token).expect(200);
    expect(mine.body.orders[0].id).toBe(id);
    expect(mine.body.orders.every((o: { customer_id: string }) => o.customer_id === customer.id)).toBe(true);
    const none = await get('/api/orders', otherRider.token).expect(200);
    expect(none.body.orders).toEqual([]);
    await get('/api/orders?status=NOPE', customer.token).expect(400);
  });
});
