import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { seedAdmin } from '../src/auth/service.js';
import { pool } from '../src/db.js';
import { seedDemo } from '../src/demo/seed.js';
import { dispatchOrder } from '../src/dispatch/dispatcher.js';
import type { Pool } from '../src/dispatch/pools.js';
import { findNearbyRiders, recordLocations } from '../src/riders/locations.js';
import { closeAllStreams } from '../src/tracking/stream.js';
import { adminToken, app, closeAll, createActors, get, pay, placeOrder, post, row, setStatus } from './helpers.js';

type Session = { token: string; id: string; user: Record<string, unknown> };
const password = 'correct horse';
const at = { lat: 12.97, lng: 77.6 };
const patch = (path: string, token: string, body: object) =>
  request(app).patch(path).set('Authorization', `Bearer ${token}`).send(body);
const del = (path: string, token: string) => request(app).delete(path).set('Authorization', `Bearer ${token}`);

async function register(body: object): Promise<Session> {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Test', email: `${randomUUID()}@example.test`, password, ...body })
    .expect(201);
  return { token: res.body.token, id: res.body.user.id, user: res.body.user };
}

let customer: Session;
let restaurant: Session;
let rider: Session;
let dish: string;

beforeAll(async () => {
  [customer, restaurant, rider] = await Promise.all([
    register({ role: 'customer', phone: '+91 98765 43210', address: '1 Home St', location: at }),
    register({ role: 'restaurant', name: 'Zesty Test Kitchen', owner_name: 'Ravi', address: '2 Main St', location: at, cuisines: ['Thai', 'Vegan'] }),
    register({ role: 'rider', vehicle_type: 'scooter', vehicle_number: 'ka 01 ab 1234' }),
  ]);
  const item = await post(`/api/restaurants/${restaurant.id}/menu`, restaurant.token, {
    name: 'Papaya Salad', price: 12_000, category: 'Salads', is_veg: true, image: 'veg-bowl',
  }).expect(201);
  dish = item.body.id;
});
afterAll(async () => {
  closeAllStreams();
  await closeAll();
});

const order = (body: object = {}) =>
  placeOrder(customer, { restaurant_id: restaurant.id, items: [{ menu_item_id: dish, quantity: 1 }], ...body });

describe('accounts', () => {
  it('refuses an account on the wrong sign-in page, but only after the password', async () => {
    const login = (body: object) => request(app).post('/api/auth/login').send({ email: customer.user.email, password, ...body });
    await login({ role: 'customer' }).expect(200);
    await login({}).expect(200);
    const wrong = await login({ role: 'restaurant' }).expect(403);
    expect(wrong.body.error).toMatchObject({ code: 'WRONG_ROLE', details: { role: 'customer' } });
    await login({ role: 'restaurant', password: 'not the one' }).expect(401);
  });

  it('seeds two admins from the environment', async () => {
    Object.assign(config, {
      ADMIN_EMAIL: `${randomUUID()}@example.test`, ADMIN_PASSWORD: 'a long admin password',
      ADMIN2_EMAIL: `${randomUUID()}@example.test`, ADMIN2_PASSWORD: 'another admin password',
    });
    await seedAdmin();
    await seedAdmin();
    for (const [email, secret] of [[config.ADMIN_EMAIL, config.ADMIN_PASSWORD], [config.ADMIN2_EMAIL, config.ADMIN2_PASSWORD]]) {
      const res = await request(app).post('/api/auth/login').send({ email, password: secret, role: 'admin' }).expect(200);
      expect(res.body.user.role).toBe('admin');
    }
  });

  it('keeps the registration details and lets people change them', async () => {
    expect((await get(`/api/riders/${rider.id}`, rider.token)).body).toMatchObject({ vehicle_type: 'scooter', vehicle_number: 'KA 01 AB 1234', capacity: 2 });
    expect((await get(`/api/restaurants/${restaurant.id}/profile`, restaurant.token)).body).toMatchObject({ owner_name: 'Ravi', cuisines: ['Thai', 'Vegan'] });
    const changed = await patch('/api/auth/me', customer.token, { name: 'Asha' }).expect(200);
    expect(changed.body).toMatchObject({ name: 'Asha', phone: '+91 98765 43210' });
    await patch('/api/auth/me', customer.token, { phone: 'call me' }).expect(400);
  });

  it('gives each customer their own addresses', async () => {
    const list = async () => (await get('/api/addresses', customer.token).expect(200)).body.addresses;
    expect(await list()).toMatchObject([{ label: 'Home', address: '1 Home St', location: at }]);
    const added = await post('/api/addresses', customer.token, { label: 'Work', address: '3 Office Rd', location: at }).expect(201);
    const other = await register({ role: 'customer' });
    await del(`/api/addresses/${added.body.id}`, other.token).expect(404);
    await del(`/api/addresses/${added.body.id}`, customer.token).expect(200);
    expect(await list()).toHaveLength(1);
    await get('/api/addresses', rider.token).expect(403);
  });
});

describe('restaurants', () => {
  it('finds restaurants by name, cuisine and dish', async () => {
    const search = async (q: string) =>
      (await request(app).get('/api/restaurants').query({ q, ...at }).expect(200)).body.restaurants.filter((r: { id: string }) => r.id === restaurant.id);
    expect(await search('zesty')).toHaveLength(1);
    expect(await search('thai')).toHaveLength(1);
    expect(await search('papaya')).toMatchObject([{ matching_items: ['Papaya Salad'], vegetarian: true, price_from: 12_000, delivery_minutes: 15 }]);
    expect(await search('%')).toHaveLength(0);
    expect(await search('sushi')).toHaveLength(0);
  });

  it('takes no orders while closed, except a repeat of an earlier one', async () => {
    const key = randomUUID();
    const body = { restaurant_id: restaurant.id, items: [{ menu_item_id: dish, quantity: 1 }], note: 'No onions' };
    const first = await placeOrder(customer, body, key).expect(201);
    expect(first.body).toMatchObject({ note: 'No onions', customer: { name: 'Asha', phone: null }, rider: null });
    await patch(`/api/restaurants/${restaurant.id}`, restaurant.token, { is_open: false }).expect(200);
    expect((await order().expect(409)).body.error.code).toBe('RESTAURANT_CLOSED');
    expect((await placeOrder(customer, body, key).expect(201)).body.id).toBe(first.body.id);
    await patch(`/api/restaurants/${restaurant.id}`, restaurant.token, { is_open: true }).expect(200);
    await order().expect(201);
  });

  it('removes items without touching past orders', async () => {
    const item = await post(`/api/restaurants/${restaurant.id}/menu`, restaurant.token, { name: 'Old dish', price: 100 }).expect(201);
    const items = [{ menu_item_id: item.body.id, quantity: 1 }];
    const past = await order({ items }).expect(201);
    await del(`/api/restaurants/${restaurant.id}/menu/${item.body.id}`, customer.token).expect(403);
    await del(`/api/restaurants/${restaurant.id}/menu/${item.body.id}`, restaurant.token).expect(200);
    const menu = await request(app).get(`/api/restaurants/${restaurant.id}/menu`).expect(200);
    expect(menu.body.items.map((i: { name: string }) => i.name)).toEqual(['Papaya Salad']);
    await order({ items }).expect(400);
    expect((await get(`/api/orders/${past.body.id}`, customer.token)).body.items[0].name).toBe('Old dish');
  });

  it('limits profiles and summaries to the owner', async () => {
    const { id, token } = restaurant;
    const other = await register({ role: 'restaurant', address: 'x', location: at });
    await get(`/api/restaurants/${id}/profile`, other.token).expect(403);
    await get(`/api/restaurants/${id}/summary`, customer.token).expect(403);
    await patch(`/api/restaurants/${id}`, other.token, { name: 'Mine now' }).expect(403);
    await patch(`/api/restaurants/${id}`, token, { image: '../secret' }).expect(400);
    expect((await request(app).get(`/api/restaurants/${id}`).expect(200)).body).not.toHaveProperty('phone');
    const summary = await get(`/api/restaurants/${id}/summary`, token).expect(200);
    expect(summary.body).toMatchObject({ sales: 0, delivered: 0, top_items: [] });
  });
});

describe('riders', () => {
  it('goes offline at once and refuses a capacity below the current load', async () => {
    const path = `/api/riders/${rider.id}`;
    await post(`${path}/location`, rider.token, at).expect(200);
    expect((await get(path, rider.token)).body.online).toBe(true);
    expect((await post(`${path}/offline`, rider.token).expect(200)).body).toMatchObject({ online: false, location: null });
    await patch(path, rider.token, { capacity: 3 }).expect(200);
    await pool.query('UPDATE riders SET active_orders = 2 WHERE id = ?', [rider.id]);
    expect((await patch(path, rider.token, { capacity: 1 }).expect(409)).body.error.code).toBe('CAPACITY_IN_USE');
    expect((await post(`${path}/offline`, rider.token).expect(409)).body.error.code).toBe('DELIVERIES_IN_PROGRESS');
    await pool.query('UPDATE riders SET active_orders = 0 WHERE id = ?', [rider.id]);
    expect((await get(`${path}/summary`, rider.token).expect(200)).body).toMatchObject({ delivered_today: 0, average_delivery_minutes: null });
  });

  it('keeps evaluation and demo riders apart, and lets registered riders work with both', async () => {
    const near = { lat: -41.3, lng: 100.2 };
    const { riders } = await createActors({ riders: 1, near });
    await post(`/api/riders/${riders[0]!.id}/location`, riders[0]!.token, near).expect(200);
    await post(`/api/riders/${rider.id}/location`, rider.token, near).expect(200);
    const demo = await register({ role: 'rider' });
    await pool.query('UPDATE users SET is_demo = TRUE WHERE id = ?', [demo.id]);
    const login = await request(app).post('/api/auth/login').send({ email: demo.user.email, password }).expect(200);
    await post(`/api/riders/${demo.id}/location`, login.body.token, near).expect(200);
    const ids = async (group: Pool) => (await findNearbyRiders(near, 3000, group)).map((r) => r.riderId).sort();
    expect(await ids('test')).toEqual([riders[0]!.id, rider.id].sort());
    expect(await ids('live')).toEqual([demo.id, rider.id].sort());
    expect(await ids('any')).toEqual([riders[0]!.id, demo.id, rider.id].sort());
  });

  it('dispatches between registered accounts and evaluation actors, but never to demo riders', async () => {
    const near = { lat: 31.7, lng: -140.4 };
    const actors = await createActors({ riders: 1, restaurants: 1, customers: 1, near });
    const [kitchen, evalRider, evalCustomer] = [actors.restaurants[0]!, actors.riders[0]!, actors.customers[0]!];
    const buyer = await register({ role: 'customer', address: 'x', location: near });
    const [demo, driver] = await Promise.all([register({ role: 'rider' }), register({ role: 'rider' })]);
    await pool.query('UPDATE users SET is_demo = TRUE WHERE id = ?', [demo.id]);
    const pickup = (await get(`/api/restaurants/${kitchen.id}`, buyer.token).expect(200)).body.location;
    const dish = (await get(`/api/restaurants/${kitchen.id}/menu`, buyer.token)).body.items[0].id;
    const north = (metres: number) => ({ lat: pickup.lat + metres / 111_195, lng: pickup.lng });
    const cook = async (who: { token: string; id: string }) => {
      const { id } = (await placeOrder(who, { restaurant_id: kitchen.id, items: [{ menu_item_id: dish }] }).expect(201)).body;
      await pay(id);
      for (const status of ['ACCEPTED', 'READY']) await setStatus(id, kitchen.token, status).expect(200);
      await dispatchOrder(id);
      return id;
    };
    const offered = async (id: string) => (await row('SELECT rider_id FROM rider_offers WHERE order_id = ?', [id])).rider_id;
    await recordLocations([{ riderId: demo.id, location: north(10) }], 'live');
    await recordLocations([{ riderId: evalRider.id, location: north(200) }], 'test');
    await recordLocations([{ riderId: driver.id, location: north(900) }], 'any');
    expect(await offered(await cook(buyer))).toBe(evalRider.id);
    await recordLocations([{ riderId: driver.id, location: north(100) }], 'any');
    expect(await offered(await cook(evalCustomer))).toBe(driver.id);
  });
});

describe('notifications', () => {
  it('reach the restaurant, the customer and admins, but not other people', async () => {
    const server = http.createServer(app).listen(0);
    const port = (server.address() as AddressInfo).port;
    const listen = async (token: string) => {
      const events: string[] = [];
      const response = await fetch(`http://127.0.0.1:${port}/api/notifications/stream`, { headers: { Authorization: `Bearer ${token}` } });
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      void (async () => {
        for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
          for (const line of chunk.split('\n')) if (line.startsWith('data: ')) events.push(`${JSON.parse(line.slice(6)).event} ${JSON.parse(line.slice(6)).order_id}`);
        }
      })();
      return events;
    };
    const other = await register({ role: 'customer' });
    const [mine, kitchen, ops, stranger] = await Promise.all([customer.token, restaurant.token, adminToken, other.token].map(listen));
    const placed = await order().expect(201);
    await pay(placed.body.id);
    await pay(placed.body.id); // another event for the same order must not alert anyone again
    await setStatus(placed.body.id, restaurant.token, 'ACCEPTED').expect(200);
    const expected = ['PLACED', 'PAID', 'ACCEPTED'].map((e) => `${e} ${placed.body.id}`);
    await expect.poll(() => mine).toEqual(expected);
    await expect.poll(() => kitchen).toEqual(expected);
    await expect.poll(() => ops!.filter((e) => e.endsWith(placed.body.id))).toEqual(expected);
    expect(stranger).toEqual([]);
    const history = await get('/api/notifications', customer.token).expect(200);
    expect(history.body.notifications[0]).toMatchObject({ event: 'ACCEPTED', order_id: placed.body.id });
    // Phone numbers are shared once the order is under way.
    expect((await get(`/api/orders/${placed.body.id}`, restaurant.token)).body.customer.phone).toBe('+91 98765 43210');
    closeAllStreams();
    server.close();
  });
});

describe('order lists', () => {
  it('separates active from past orders and loads older pages', async () => {
    const { body } = await get('/api/orders?scope=active&limit=1', customer.token).expect(200);
    expect(body.orders).toHaveLength(1);
    const next = await get(`/api/orders?scope=active&limit=50&before=${body.orders[0].created_at}`, customer.token).expect(200);
    expect(next.body.orders.map((o: { id: string }) => o.id)).not.toContain(body.orders[0].id);
    expect(next.body.orders.length).toBeGreaterThan(0);
    expect((await get('/api/orders?scope=past', customer.token)).body.orders).toEqual([]);
  });
});

describe('admin monitoring', () => {
  it('separates live from test orders and stays closed to others', async () => {
    const { customers, restaurants } = await createActors({ customers: 1, restaurants: 1 });
    const test = await placeOrder(customers[0]!, { restaurant_id: restaurants[0]!.id }).expect(201);
    const ids = async (source: string) =>
      (await get(`/api/orders?source=${source}&limit=200`, adminToken).expect(200)).body.orders.map((o: { id: string }) => o.id);
    expect(await ids('test')).toContain(test.body.id);
    expect(await ids('live')).not.toContain(test.body.id);
    for (const path of ['stats', 'delays', 'offers', 'trends', 'system', 'restaurants']) {
      await get(`/api/admin/${path}`, adminToken).expect(200);
      await get(`/api/admin/${path}?source=live`, adminToken).expect(200);
      await get(`/api/admin/${path}`, customer.token).expect(403);
    }
    const { body } = await get('/api/admin/restaurants', adminToken);
    expect(body.restaurants.find((r: { id: string }) => r.id === restaurant.id)).toMatchObject({ is_open: true, preparing: 1, sales_today: 12_000 });
    expect(body.restaurants.map((r: { id: string }) => r.id)).not.toContain(restaurants[0]!.id);
    const trends = (await get('/api/admin/trends?source=live', adminToken)).body.hours;
    expect(trends).toHaveLength(24);
    expect(trends.at(-1).orders + trends.at(-2).orders).toBeGreaterThan(0);
    const system = (await get('/api/admin/system', adminToken)).body;
    expect(system.api.requests).toBeGreaterThan(0);
    expect(system.mysql_ms).toBeGreaterThan(0);
  });
});

describe('demo data', () => {
  it('fills in missing accounts once and keeps later changes', async () => {
    config.DEMO_PASSWORD = 'a demo password';
    // An account from the first version of the demo, without the new details.
    await request(app).post('/api/auth/register').send({ role: 'customer', name: 'Old', email: 'customer@demo.test', password }).expect(201);
    await seedDemo();
    const count = async () => (await row("SELECT COUNT(*) AS n FROM users WHERE email LIKE '%@demo.test' AND role <> 'admin'", [])).n;
    expect(await count()).toBe(17);
    expect((await row("SELECT name, phone FROM users WHERE email = 'customer@demo.test'", [])).name).toBe('Asha Menon');
    const kitchen = await row("SELECT id FROM users WHERE email = 'restaurant1@demo.test'", []);
    await pool.query("UPDATE restaurants SET prep_minutes = 33 WHERE id = ?", [kitchen.id]);
    await seedDemo();
    expect(await count()).toBe(17);
    expect((await row('SELECT prep_minutes FROM restaurants WHERE id = ?', [kitchen.id])).prep_minutes).toBe(33);
    expect((await row('SELECT COUNT(*) AS n FROM menu_items WHERE restaurant_id = ?', [kitchen.id])).n).toBe(8);
  }, 20_000); // hashes 17 passwords
});
