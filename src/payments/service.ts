import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { lockOrder } from '../orders/lock.js';
import { notifyOrder } from '../notifications/notify.js';
import { publishOrderChange } from '../tracking/events.js';
import { idSchema } from '../validation.js';

export const paymentEventSchema = z.object({
  id: z.string().min(1).max(191),
  type: z.literal('payment.succeeded'),
  data: z.object({ order_id: idSchema.toLowerCase(), amount: z.number().int() }),
});
export type PaymentEvent = z.infer<typeof paymentEventSchema>;

export type PaymentResult = { duplicate: boolean; payment_status: 'PENDING' | 'PAID' | 'REFUNDED' };

/**
 * Applies a verified event. The event id is a primary key, inserted in the same
 * transaction as its effect, so the effect happens once however often it is delivered.
 */
export async function applyPayment(event: PaymentEvent): Promise<PaymentResult> {
  const { order_id: orderId, amount } = event.data;
  try {
    const result = await withTransaction(async (conn) => {
      const order = await lockOrder(conn, orderId);
      if (order.total !== amount) {
        throw new AppError(422, 'AMOUNT_MISMATCH', 'The amount does not match the order total');
      }
      await conn.query('INSERT INTO payment_events SET ?', [
        { id: event.id, type: event.type, order_id: orderId, amount },
      ]);
      // A second event for an order that is already settled is kept, but changes nothing.
      if (order.payment_status !== 'PENDING') return { settled: false, payment_status: order.payment_status };

      // The customer cancelled before the payment arrived, so it is refunded at once.
      const refund = order.status === 'CANCELLED';
      const paymentStatus = refund ? 'REFUNDED' : 'PAID';
      await conn.query('INSERT INTO payments SET ?', [
        { order_id: orderId, amount, event_id: event.id, refunded_at: refund ? new Date() : null },
      ]);
      await conn.query('UPDATE orders SET payment_status = ?, version = version + 1 WHERE id = ?', [
        paymentStatus,
        orderId,
      ]);
      return { settled: true, payment_status: paymentStatus } as const;
    });
    if (result.settled) await publishOrderChange(orderId);
    // Only the event that really paid the order may tell the restaurant about it.
    if (result.settled && result.payment_status === 'PAID') await notifyOrder(orderId, 'PAID');
    return { duplicate: false, payment_status: result.payment_status };
  } catch (err) {
    if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
    const [rows] = await pool.query<RowDataPacket[]>('SELECT payment_status FROM orders WHERE id = ?', [orderId]);
    return { duplicate: true, payment_status: rows[0]!.payment_status };
  }
}
