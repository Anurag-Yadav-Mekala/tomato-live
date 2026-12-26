import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { AppError } from '../errors.js';
import type { OrderStatus } from './transitions.js';

export type OrderRow = {
  id: string;
  customer_id: string;
  restaurant_id: string;
  rider_id: string | null;
  status: OrderStatus;
  payment_status: 'PENDING' | 'PAID' | 'REFUNDED';
  dispatch_status: 'NONE' | 'SEARCHING' | 'OFFERED' | 'ASSIGNED';
  total: number;
};

/**
 * Locks an order until the transaction ends. Everything that changes an order, its
 * offers or its rider's counters takes this lock first, then the rider, then the offer.
 */
export async function lockOrder(conn: PoolConnection, id: string): Promise<OrderRow> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT id, customer_id, restaurant_id, rider_id, status, payment_status, dispatch_status, total
     FROM orders WHERE id = ? FOR UPDATE`,
    [id],
  );
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Order not found');
  return rows[0] as OrderRow;
}
