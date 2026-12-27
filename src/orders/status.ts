import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AuthUser } from '../auth/tokens.js';
import { withTransaction } from '../db.js';
import { endBatch } from '../dispatch/offers.js';
import { enqueueDispatch, enqueueRiderFree } from '../dispatch/queue.js';
import { AppError } from '../errors.js';
import { notifyOrder } from '../notifications/notify.js';
import { publishOrderChange, publishRiderOrders } from '../tracking/events.js';
import { lockOrder } from './lock.js';
import type { OrderRow } from './lock.js';
import { assertParticipant, loadOrder } from './queries.js';
import type { Order } from './schemas.js';
import { checkTransition } from './transitions.js';
import type { OrderStatus } from './transitions.js';

export async function changeStatus(user: AuthUser, id: string, to: OrderStatus, reason?: string): Promise<Order> {
  const { riderId, freedRiderId, offeredRiderId } = await withTransaction(async (conn) => {
    const order = await lockOrder(conn, id);
    assertParticipant(user, order);

    const result = checkTransition(order.status, to, user.role);
    if (result === 'illegal') {
      throw new AppError(409, 'ILLEGAL_TRANSITION', `An order cannot go from ${order.status} to ${to}`);
    }
    if (result === 'forbidden') {
      throw new AppError(403, 'FORBIDDEN', `A ${user.role} cannot move an order from ${order.status} to ${to}`);
    }
    if (to === 'ACCEPTED' && order.payment_status !== 'PAID') {
      throw new AppError(409, 'PAYMENT_REQUIRED', 'The order can be accepted only after payment succeeds');
    }
    if (to === 'PICKED_UP' && !order.rider_id) {
      throw new AppError(409, 'NO_RIDER_ASSIGNED', 'No rider has accepted this order yet');
    }

    const changes: Record<string, unknown> = { status: to };
    if (to === 'READY') {
      changes.ready_at = new Date();
      changes.dispatch_status = 'SEARCHING';
    }
    if (to === 'CANCELLED') {
      changes.dispatch_status = 'NONE';
      if (order.payment_status === 'PAID') changes.payment_status = 'REFUNDED';
    }

    const freed = to === 'DELIVERED' || to === 'CANCELLED' ? await releaseRider(conn, order) : null;
    if (changes.payment_status === 'REFUNDED') {
      await conn.query('UPDATE payments SET refunded_at = NOW(3) WHERE order_id = ?', [id]);
    }
    await conn.query('UPDATE orders SET ?, version = version + 1 WHERE id = ?', [changes, id]);
    await conn.query('INSERT INTO order_status_history SET ?', [
      {
        order_id: id,
        from_status: order.status,
        to_status: to,
        actor_id: user.id,
        actor_role: user.role,
        reason: reason ?? null,
      },
    ]);
    return { riderId: order.rider_id, freedRiderId: freed, offeredRiderId: order.rider_id ? undefined : freed };
  });
  // Only after the commit, so the worker always sees the new state.
  await publishOrderChange(id);
  if (riderId) await publishRiderOrders(riderId);
  if (to === 'READY') await enqueueDispatch([id]);
  if (freedRiderId) await enqueueRiderFree(freedRiderId);
  if (!user.isEval) await notifyOrder(id, to as Exclude<OrderStatus, 'PLACED'>, offeredRiderId ?? undefined);
  return loadOrder(id);
}

/**
 * Frees the slot this order holds: an active one if a rider is assigned, or a reserved
 * one if an offer is pending. It runs once per order, because DELIVERED and CANCELLED
 * are final and the caller holds the order lock. Returns the rider that was freed.
 */
async function releaseRider(conn: PoolConnection, order: OrderRow): Promise<string | null> {
  if (order.rider_id) {
    await conn.query('UPDATE riders SET active_orders = active_orders - 1 WHERE id = ?', [order.rider_id]);
    return order.rider_id;
  }
  const [offers] = await conn.query<RowDataPacket[]>(
    "SELECT id, rider_id, batch_id FROM rider_offers WHERE order_id = ? AND status = 'PENDING'",
    [order.id],
  );
  const offer = offers[0];
  if (!offer) return null;
  await conn.query('UPDATE riders SET reserved_slots = reserved_slots - 1 WHERE id = ?', [offer.rider_id]);
  await conn.query("UPDATE rider_offers SET status = 'CANCELLED', responded_at = NOW(3) WHERE id = ?", [offer.id]);
  await endBatch(conn, offer.rider_id, offer.batch_id);
  return offer.rider_id;
}
