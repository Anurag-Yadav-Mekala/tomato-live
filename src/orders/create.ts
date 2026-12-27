import { createHash, randomUUID } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AuthUser } from '../auth/tokens.js';
import { pool, withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { travelSeconds } from '../geo.js';
import { notifyOrder } from '../notifications/notify.js';
import type { Location } from '../validation.js';
import { loadOrder } from './queries.js';
import type { CreateOrderInput, Order } from './schemas.js';

const MAX_TOTAL = 100_000_000; // paise
/** Time allowed for payment (1 min), finding a rider (2) and pickup (7). See support/delay.ts. */
const HANDOVER_SECONDS = 10 * 60;

/**
 * The idempotency record is the first insert of the transaction. Its primary key
 * (customer, key) makes a concurrent duplicate wait for this one and then fail, and
 * a rolled-back order removes the record too, so the key can be used again.
 */
export async function createOrder(
  user: AuthUser,
  key: string,
  input: CreateOrderInput,
): Promise<{ order: Order; replayed: boolean }> {
  // Hashing the validated body ignores JSON formatting, field order and unknown fields.
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const orderId = randomUUID();
  try {
    await withTransaction(async (conn) => {
      await conn.query('INSERT INTO idempotency_records SET ?', [
        { customer_id: user.id, idempotency_key: key, request_hash: hash, order_id: orderId },
      ]);
      await insertOrder(conn, user, orderId, input);
    });
    if (!user.isEval) await notifyOrder(orderId, 'PLACED');
    return { order: await loadOrder(orderId), replayed: false };
  } catch (err) {
    if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
    return { order: await loadOriginal(user.id, key, hash), replayed: true };
  }
}

async function loadOriginal(customerId: string, key: string, hash: string): Promise<Order> {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT request_hash, order_id FROM idempotency_records WHERE customer_id = ? AND idempotency_key = ?',
    [customerId, key],
  );
  const record = rows[0];
  if (!record) throw new Error('Idempotency record is missing after a duplicate insert');
  if (record.request_hash !== hash) {
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'This Idempotency-Key was already used with a different request');
  }
  return loadOrder(record.order_id);
}

async function insertOrder(conn: PoolConnection, user: AuthUser, orderId: string, input: CreateOrderInput) {
  const [restaurants] = await conn.query<RowDataPacket[]>('SELECT * FROM restaurants WHERE id = ?', [
    input.restaurant_id,
  ]);
  const restaurant = restaurants[0];
  if (!restaurant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');
  if (!restaurant.is_open && !user.isEval) {
    throw new AppError(409, 'RESTAURANT_CLOSED', `${restaurant.name} is closed right now`);
  }

  const lines = await priceItems(conn, user, input);
  const total = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  if (total > MAX_TOTAL) throw new AppError(400, 'TOTAL_TOO_LARGE', 'The order total is too large');

  const delivery = await resolveDelivery(conn, user.id, input.delivery);
  const travel = travelSeconds({ lat: restaurant.lat, lng: restaurant.lng }, delivery.location);
  const promisedSeconds = Math.round(restaurant.prep_minutes * 60 + HANDOVER_SECONDS + travel);

  await conn.query('INSERT INTO orders SET ?', [
    {
      id: orderId,
      customer_id: user.id,
      restaurant_id: input.restaurant_id,
      total,
      delivery_address: delivery.address,
      delivery_lat: delivery.location.lat,
      delivery_lng: delivery.location.lng,
      note: input.note ?? null,
      promised_at: new Date(Date.now() + promisedSeconds * 1000),
    },
  ]);
  await conn.query('INSERT INTO order_items (order_id, menu_item_id, name, unit_price, quantity) VALUES ?', [
    lines.map((line) => [orderId, line.id, line.name, line.price, line.quantity]),
  ]);
  await conn.query('INSERT INTO order_status_history SET ?', [
    { order_id: orderId, to_status: 'PLACED', actor_id: user.id, actor_role: user.role },
  ]);
}

/** Prices always come from the menu, never from the request. */
async function priceItems(conn: PoolConnection, user: AuthUser, input: CreateOrderInput) {
  const [menu] = await conn.query<RowDataPacket[]>(
    'SELECT id, name, price, is_available FROM menu_items WHERE restaurant_id = ? AND NOT is_removed ORDER BY name, id',
    [input.restaurant_id],
  );
  let requested = input.items;
  if (!requested) {
    const first = menu.find((item) => item.is_available);
    if (!user.isEval || !first) {
      throw new AppError(400, 'VALIDATION_ERROR', 'The request is not valid', [
        { path: 'items', message: 'Send at least one item' },
      ]);
    }
    requested = [{ menu_item_id: first.id, quantity: 1 }];
  }
  const menuById = new Map(menu.map((item) => [item.id as string, item]));
  return requested.map(({ menu_item_id, quantity }) => {
    const item = menuById.get(menu_item_id);
    if (!item) throw new AppError(400, 'UNKNOWN_ITEM', `Item ${menu_item_id} is not on this restaurant's menu`);
    if (!item.is_available) throw new AppError(409, 'ITEM_UNAVAILABLE', `${item.name} is not available`);
    return { id: item.id as string, name: item.name as string, price: item.price as number, quantity };
  });
}

async function resolveDelivery(
  conn: PoolConnection,
  customerId: string,
  requested: CreateOrderInput['delivery'],
): Promise<{ address: string | null; location: Location }> {
  if (requested) return { address: requested.address ?? null, location: requested.location };
  const [rows] = await conn.query<RowDataPacket[]>('SELECT address, lat, lng FROM customers WHERE id = ?', [customerId]);
  const saved = rows[0];
  if (!saved || saved.lat === null || saved.lng === null) {
    throw new AppError(400, 'VALIDATION_ERROR', 'The request is not valid', [
      { path: 'delivery', message: 'Required, because this account has no saved address' },
    ]);
  }
  return { address: saved.address, location: { lat: saved.lat, lng: saved.lng } };
}
