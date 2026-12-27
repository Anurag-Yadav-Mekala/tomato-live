import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db.js';
import { orderStatuses } from '../orders/transitions.js';
import { countOnlineRiders } from '../riders/locations.js';

export const statsSchema = z.object({
  orders: z.record(z.enum(orderStatuses), z.number().int()).meta({ description: 'Orders of the last 24 hours' }),
  waiting_for_rider: z.number().int(),
  oldest_wait_seconds: z.number().int().nullable(),
  riders_online: z.number().int(),
  payments: z.object({ received: z.number().int(), refunded: z.number().int() }).meta({ description: 'Paise, last 24 hours' }),
  offers: z
    .object({ accepted: z.number().int(), rejected: z.number().int(), expired: z.number().int(), batched: z.number().int() })
    .meta({ description: 'Last 24 hours' }),
  average_assign_seconds: z.number().nullable().meta({ description: 'From READY to an accepted offer, last 24 hours' }),
});

export const sourceQuery = z.object({
  source: z.enum(['live', 'test']).optional().meta({ description: 'Leave evaluation orders out, or count only them' }),
});
export type Source = 'live' | 'test';

/** Limits a query on `orders o` to real and demo customers, or to evaluation customers. */
export const fromSource = (source?: Source) =>
  source ? `AND o.customer_id IN (SELECT id FROM users WHERE is_eval = ${source === 'test' ? 1 : 0})` : '';

const DAY = 'NOW(3) - INTERVAL 24 HOUR';

async function one(sql: string): Promise<RowDataPacket> {
  const [rows] = await pool.query<RowDataPacket[]>(sql);
  return rows[0]!;
}

export async function loadStats(source?: Source): Promise<z.infer<typeof statsSchema>> {
  const [byStatus, waiting, payments, offers, ridersOnline] = await Promise.all([
    pool.query<RowDataPacket[]>(`SELECT status, COUNT(*) AS n FROM orders o WHERE created_at > ${DAY} ${fromSource(source)} GROUP BY status`),
    one(`SELECT COUNT(*) AS n, TIMESTAMPDIFF(SECOND, MIN(ready_at), NOW(3)) AS oldest
         FROM orders o WHERE status = 'READY' AND dispatch_status IN ('SEARCHING', 'OFFERED') ${fromSource(source)}`),
    one(`SELECT COALESCE(SUM(p.amount), 0) AS received, COALESCE(SUM(IF(p.refunded_at IS NULL, 0, p.amount)), 0) AS refunded
         FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.paid_at > ${DAY} ${fromSource(source)}`),
    one(`SELECT COALESCE(SUM(f.status = 'ACCEPTED'), 0) AS accepted, COALESCE(SUM(f.status = 'REJECTED'), 0) AS rejected,
                COALESCE(SUM(f.status = 'EXPIRED'), 0) AS expired,
                COALESCE(SUM(f.status = 'ACCEPTED' AND f.batch_id IS NOT NULL), 0) AS batched,
                AVG(IF(f.status = 'ACCEPTED', TIMESTAMPDIFF(MICROSECOND, o.ready_at, f.responded_at) / 1e6, NULL)) AS assign
         FROM rider_offers f JOIN orders o ON o.id = f.order_id WHERE f.created_at > ${DAY} ${fromSource(source)}`),
    countOnlineRiders(source),
  ]);
  const counts = new Map(byStatus[0].map((r) => [r.status as string, r.n as number]));
  return {
    orders: Object.fromEntries(orderStatuses.map((s) => [s, counts.get(s) ?? 0])) as z.infer<typeof statsSchema>['orders'],
    waiting_for_rider: waiting.n,
    oldest_wait_seconds: waiting.oldest,
    riders_online: ridersOnline,
    payments: { received: payments.received, refunded: payments.refunded },
    offers: { accepted: offers.accepted, rejected: offers.rejected, expired: offers.expired, batched: offers.batched },
    average_assign_seconds: offers.assign === null ? null : Number(Number(offers.assign).toFixed(1)),
  };
}

export const activitySchema = z.object({
  offers: z.array(
    z.object({
      offer_id: z.uuid(),
      order_id: z.uuid(),
      rider_id: z.uuid(),
      rider_name: z.string(),
      status: z.enum(['PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED']),
      distance_m: z.number().int(),
      batched: z.boolean(),
      created_at: z.iso.datetime(),
    }),
  ),
});

/** The latest 50 offers. */
export async function loadActivity(source?: Source): Promise<z.infer<typeof activitySchema>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT f.*, u.name FROM rider_offers f JOIN users u ON u.id = f.rider_id
     JOIN orders o ON o.id = f.order_id ${source ? `WHERE TRUE ${fromSource(source)}` : ''} ORDER BY f.created_at DESC LIMIT 50`,
  );
  return {
    offers: rows.map((r) => ({
      offer_id: r.id,
      order_id: r.order_id,
      rider_id: r.rider_id,
      rider_name: r.name,
      status: r.status,
      distance_m: r.distance_m,
      batched: r.batch_id !== null,
      created_at: r.created_at.toISOString(),
    })),
  };
}
