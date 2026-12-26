import { randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool, withTransaction } from '../src/db.js';
import { migrate } from '../src/migrate.js';

const customer = randomUUID();
const restaurant = randomUUID();
const rider = randomUUID();

async function addUser(id: string, role: string) {
  await pool.query('INSERT INTO users (id, role, name, is_eval) VALUES (?, ?, ?, TRUE)', [id, role, role]);
}

async function addOrder(fields: Record<string, unknown> = {}) {
  const id = randomUUID();
  await pool.query('INSERT INTO orders SET ?', [
    {
      id,
      customer_id: customer,
      restaurant_id: restaurant,
      total: 100,
      delivery_lat: 12.9,
      delivery_lng: 77.6,
      promised_at: new Date(),
      ...fields,
    },
  ]);
  return id;
}

function addOffer(orderId: string, status = 'PENDING') {
  return pool.query('INSERT INTO rider_offers SET ?', [
    { id: randomUUID(), order_id: orderId, rider_id: rider, status, distance_m: 10, expires_at: new Date() },
  ]);
}

beforeAll(async () => {
  await Promise.all([addUser(customer, 'customer'), addUser(restaurant, 'restaurant'), addUser(rider, 'rider')]);
  await pool.query('INSERT INTO customers (id) VALUES (?)', [customer]);
  await pool.query("INSERT INTO restaurants (id, name, address, lat, lng) VALUES (?, 'R', 'A', 12.9, 77.6)", [restaurant]);
  await pool.query('INSERT INTO riders (id, capacity) VALUES (?, 2)', [rider]);
});

afterAll(async () => {
  // These offers were written without reserving a slot, so no dispatch test should find them.
  await pool.query("UPDATE rider_offers SET status = 'CANCELLED' WHERE rider_id = ?", [rider]);
  await pool.end();
});

describe('database rules', () => {
  it('does not apply a migration twice', async () => {
    expect(await migrate()).toEqual([]);
  });

  it('refuses rider load above capacity or below zero', async () => {
    const set = (sql: string) => pool.query(`UPDATE riders SET ${sql} WHERE id = ?`, [rider]);
    await expect(set('active_orders = 2, reserved_slots = 1')).rejects.toThrow(/ck_riders_load/);
    await expect(set('reserved_slots = -1')).rejects.toThrow(/ck_riders_reserved/);
    await expect(set('active_orders = -1')).rejects.toThrow(/ck_riders_active/);
  });

  it('allows one live offer per order, and a new one after it ends', async () => {
    const order = await addOrder();
    await addOffer(order);
    await expect(addOffer(order)).rejects.toThrow(/uq_offers_live_order/);
    await expect(addOffer(order, 'ACCEPTED')).rejects.toThrow(/uq_offers_live_order/);
    await pool.query("UPDATE rider_offers SET status = 'EXPIRED' WHERE order_id = ?", [order]);
    await addOffer(order);
  });

  it('refuses unpaid progress and pickup without a rider', async () => {
    await expect(addOrder({ status: 'ACCEPTED' })).rejects.toThrow(/ck_orders_paid/);
    await expect(addOrder({ status: 'PICKED_UP', payment_status: 'PAID' })).rejects.toThrow(/ck_orders_rider/);
  });

  it('allows missing passwords only for eval actors, and never an eval admin', async () => {
    const add = (role: string, isEval: boolean) =>
      pool.query("INSERT INTO users (id, role, name, is_eval) VALUES (?, ?, 'x', ?)", [randomUUID(), role, isEval]);
    await expect(add('customer', false)).rejects.toThrow(/ck_users_credentials/);
    await expect(add('admin', true)).rejects.toThrow(/ck_users_eval_role/);
  });
});

describe('withTransaction', () => {
  it('rolls back when the work fails', async () => {
    const id = randomUUID();
    await expect(
      withTransaction(async (conn) => {
        await conn.query("INSERT INTO users (id, role, name, is_eval) VALUES (?, 'rider', 'x', TRUE)", [id]);
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    const [rows] = await pool.query<RowDataPacket[]>('SELECT id FROM users WHERE id = ?', [id]);
    expect(rows).toHaveLength(0);
  });

  it('recovers when two transactions deadlock', async () => {
    const [a, b] = await Promise.all([addOrder(), addOrder()]);
    let runs = 0;
    const lockBoth = (first: string, second: string) =>
      withTransaction(async (conn) => {
        runs++;
        await conn.query('SELECT id FROM orders WHERE id = ? FOR UPDATE', [first]);
        await new Promise((resolve) => setTimeout(resolve, 100));
        await conn.query('UPDATE orders SET version = version + 1 WHERE id = ?', [second]);
      });
    await Promise.all([lockBoth(a, b), lockBoth(b, a)]);
    expect(runs).toBeGreaterThan(2);
    const [rows] = await pool.query<RowDataPacket[]>('SELECT version FROM orders WHERE id IN (?, ?)', [a, b]);
    expect(rows.map((r) => r.version)).toEqual([2, 2]);
  });
});
