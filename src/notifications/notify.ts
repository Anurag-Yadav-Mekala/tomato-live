import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { registry } from '../openapi.js';
import { redis } from '../redis.js';

export const orderEvents = [
  'PLACED', 'PAID', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED', 'OFFERED', 'OFFER_ENDED', 'RIDER_ASSIGNED',
] as const;
export type OrderEvent = (typeof orderEvents)[number];

export const notificationSchema = registry.register(
  'Notification',
  z.object({
    event: z.enum(orderEvents),
    order_id: z.uuid(),
    restaurant_name: z.string(),
    at: z.iso.datetime(),
  }),
);
export type Notification = z.infer<typeof notificationSchema>;

export const userChannel = (userId: string) => `user:${userId}`;
/** Everything that happens to real and demo orders, for admins. */
export const OPS_CHANNEL = 'ops';

/**
 * Tells the people in an order that something happened. Call it after the commit. Screens reload
 * their data on every message, so a lost one only delays the next refresh. Evaluation actors have
 * no screens, so an order between two of them is skipped.
 */
export async function notifyOrder(orderId: string, event: OrderEvent, offeredRiderId?: string) {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT o.customer_id, o.restaurant_id, o.rider_id, r.name, c.is_eval FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id JOIN users c ON c.id = o.customer_id JOIN users ru ON ru.id = r.id
       WHERE o.id = ? AND NOT (c.is_eval AND ru.is_eval)`,
      [orderId],
    );
    const order = rows[0];
    if (!order) return;
    const message: Notification = {
      event, order_id: orderId, restaurant_name: order.name, at: new Date().toISOString(),
    };
    // An offer is between dispatch and one rider. Everyone else hears about it when it is accepted.
    const people = event.startsWith('OFFER')
      ? [offeredRiderId]
      : [order.customer_id, order.restaurant_id, order.rider_id, offeredRiderId];
    const channels = [...(order.is_eval ? [] : [OPS_CHANNEL]), ...new Set(people.filter(Boolean).map(userChannel))];
    await Promise.all(channels.map((channel) => redis.publish(channel, JSON.stringify(message))));
  } catch (err) {
    logger.error({ err, order_id: orderId }, 'could not send notification');
  }
}
