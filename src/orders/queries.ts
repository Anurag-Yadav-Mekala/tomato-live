import type { RowDataPacket } from 'mysql2/promise';
import type { AuthUser } from '../auth/tokens.js';
import { pool } from '../db.js';
import { AppError } from '../errors.js';
import type { z } from 'zod';
import type { Order, OrderSummary, listOrdersQuery } from './schemas.js';
import type { OrderStatus } from './transitions.js';

const SELECT_ORDERS = `
  SELECT o.*, r.name AS restaurant_name, r.address AS restaurant_address,
         r.lat AS restaurant_lat, r.lng AS restaurant_lng, ru.phone AS restaurant_phone,
         c.name AS customer_name, c.phone AS customer_phone,
         d.name AS rider_name, d.phone AS rider_phone, v.vehicle_type, v.vehicle_number,
         (SELECT MIN(h.created_at) FROM order_status_history h WHERE h.order_id = o.id AND h.to_status = 'ACCEPTED') AS accepted_at
  FROM orders o JOIN restaurants r ON r.id = o.restaurant_id JOIN users ru ON ru.id = r.id
  JOIN users c ON c.id = o.customer_id
  LEFT JOIN users d ON d.id = o.rider_id LEFT JOIN riders v ON v.id = o.rider_id`;

/** Phone numbers are shared only between the people in an order, and only while it is under way. */
const sharesPhones = (status: OrderStatus) => ['ACCEPTED', 'READY', 'PICKED_UP'].includes(status);

const iso = (value: Date | null) => (value ? value.toISOString() : null);

async function toSummaries(rows: RowDataPacket[]): Promise<OrderSummary[]> {
  if (rows.length === 0) return [];
  const [items] = await pool.query<RowDataPacket[]>(
    'SELECT order_id, menu_item_id, name, unit_price, quantity FROM order_items WHERE order_id IN (?) ORDER BY id',
    [rows.map((r) => r.id)],
  );
  const itemsByOrder = Map.groupBy(items, (item) => item.order_id as string);
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    total: row.total,
    payment_status: row.payment_status,
    dispatch_status: row.dispatch_status,
    customer_id: row.customer_id,
    restaurant_id: row.restaurant_id,
    rider_id: row.rider_id,
    items: (itemsByOrder.get(row.id) ?? []).map(({ menu_item_id, name, unit_price, quantity }) => ({
      menu_item_id,
      name,
      unit_price,
      quantity,
    })),
    pickup: {
      name: row.restaurant_name,
      address: row.restaurant_address,
      location: { lat: row.restaurant_lat, lng: row.restaurant_lng },
    },
    delivery: { address: row.delivery_address, location: { lat: row.delivery_lat, lng: row.delivery_lng } },
    note: row.note,
    customer: { name: row.customer_name, phone: sharesPhones(row.status) ? row.customer_phone : null },
    restaurant: { name: row.restaurant_name, phone: sharesPhones(row.status) ? row.restaurant_phone : null },
    rider: row.rider_id && {
      name: row.rider_name,
      phone: sharesPhones(row.status) ? row.rider_phone : null,
      vehicle_type: row.vehicle_type,
      vehicle_number: row.vehicle_number,
    },
    version: row.version,
    promised_at: row.promised_at.toISOString(),
    accepted_at: iso(row.accepted_at),
    ready_at: iso(row.ready_at),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  }));
}

type Parties = { customer_id: string; restaurant_id: string; rider_id: string | null };

/** Whether this user is the order's customer, restaurant or assigned rider, or an admin. */
export function isParticipant(user: AuthUser, order: Parties): boolean {
  switch (user.role) {
    case 'admin':
      return true;
    case 'customer':
      return order.customer_id === user.id;
    case 'restaurant':
      return order.restaurant_id === user.id;
    case 'rider':
      return order.rider_id === user.id;
  }
}

export function assertParticipant(user: AuthUser, order: Parties) {
  if (!isParticipant(user, order)) throw new AppError(403, 'FORBIDDEN', 'This is not your order');
}

export async function loadOrder(id: string): Promise<Order> {
  const [rows] = await pool.query<RowDataPacket[]>(`${SELECT_ORDERS} WHERE o.id = ?`, [id]);
  const [summary] = await toSummaries(rows);
  if (!summary) throw new AppError(404, 'NOT_FOUND', 'Order not found');
  const [history] = await pool.query<RowDataPacket[]>(
    'SELECT * FROM order_status_history WHERE order_id = ? ORDER BY id',
    [id],
  );
  return {
    ...summary,
    history: history.map((h) => ({
      from: h.from_status,
      to: h.to_status,
      by: h.actor_role,
      reason: h.reason,
      at: h.created_at.toISOString(),
    })),
  };
}

export async function getOrder(user: AuthUser, id: string): Promise<Order> {
  const order = await loadOrder(id);
  // A rider may also look at an order they are being offered.
  if (user.role === 'rider' && order.dispatch_status === 'OFFERED') {
    const [offers] = await pool.query<RowDataPacket[]>(
      "SELECT 1 FROM rider_offers WHERE order_id = ? AND rider_id = ? AND status = 'PENDING'",
      [id, user.id],
    );
    if (offers.length > 0) {
      return { ...order, customer: { ...order.customer, phone: null }, restaurant: { ...order.restaurant, phone: null } };
    }
  }
  assertParticipant(user, order);
  return order;
}

const ownerColumn = { customer: 'customer_id', restaurant: 'restaurant_id', rider: 'rider_id' } as const;

/** Newest first. Everyone sees their own orders; an admin sees all of them. */
export async function listOrders(user: AuthUser, filter: z.infer<typeof listOrdersQuery>) {
  const where: string[] = [];
  const values: unknown[] = [];
  if (user.role !== 'admin') {
    where.push(`o.${ownerColumn[user.role]} = ?`);
    values.push(user.id);
  }
  if (filter.status) {
    where.push('o.status = ?');
    values.push(filter.status);
  }
  if (filter.scope) where.push(`o.status ${filter.scope === 'past' ? 'IN' : 'NOT IN'} ('DELIVERED', 'CANCELLED')`);
  if (filter.before) {
    where.push('o.created_at < ?');
    values.push(new Date(filter.before));
  }
  if (filter.source) {
    where.push('c.is_eval = ?');
    values.push(filter.source === 'test');
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `${SELECT_ORDERS} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY o.created_at DESC, o.id LIMIT ?`,
    [...values, filter.limit],
  );
  return toSummaries(rows);
}
