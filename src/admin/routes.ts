import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { requireAuth } from '../auth/tokens.js';
import { pool } from '../db.js';
import { documentRoute } from '../openapi.js';
import { orderStatuses } from '../orders/transitions.js';
import { getPositions } from '../riders/locations.js';
import {
  loadSystem,
  loadTrends,
  monitorRestaurants,
  restaurantsSchema,
  systemSchema,
  trendsSchema,
} from './monitor.js';
import { activitySchema, fromSource, loadActivity, loadStats, sourceQuery, statsSchema } from './queries.js';
import type { Source } from './queries.js';
import { classifyDelay, delayReasons, loadTimelines } from '../support/delay.js';

const reportSchema = z.object({
  late_orders: z.number().int(),
  by_reason: z.record(z.enum(delayReasons), z.number().int()),
  orders: z.array(
    z.object({
      order_id: z.uuid(),
      status: z.enum(orderStatuses),
      minutes_late: z.number().int(),
      reason: z.enum(delayReasons),
      promised_at: z.iso.datetime(),
    }),
  ),
});

/** Orders from the last 24 hours that missed their promised time, newest first. */
async function delayReport(source?: Source): Promise<z.infer<typeof reportSchema>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT o.id, o.rider_id FROM orders o
     WHERE o.created_at > NOW(3) - INTERVAL 24 HOUR AND o.status <> 'CANCELLED' ${fromSource(source)}
       AND o.promised_at < IF(o.status = 'DELIVERED',
         (SELECT MAX(h.created_at) FROM order_status_history h WHERE h.order_id = o.id AND h.to_status = 'DELIVERED'),
         NOW(3))
     ORDER BY o.created_at DESC LIMIT 500`,
  );
  const riderOf = new Map(rows.map((r) => [r.id as string, r.rider_id as string | null]));
  const positions = await getPositions([...new Set([...riderOf.values()].filter((id) => id !== null))]);
  const now = new Date();
  const byReason = Object.fromEntries(delayReasons.map((reason) => [reason, 0])) as Record<
    (typeof delayReasons)[number],
    number
  >;
  const orders = (await loadTimelines([...riderOf.keys()])).flatMap((timeline) => {
    const riderId = riderOf.get(timeline.id);
    const delay = classifyDelay(timeline, now, {
      etaSeconds: null,
      riderOnline: riderId ? (positions.get(riderId)?.online ?? false) : null,
    });
    if (!delay.reason) return [];
    byReason[delay.reason]++;
    return [
      {
        order_id: timeline.id,
        status: timeline.status,
        minutes_late: delay.minutes_late,
        reason: delay.reason,
        promised_at: timeline.promised_at.toISOString(),
      },
    ];
  });
  orders.sort((a, b) => b.promised_at.localeCompare(a.promised_at));
  return { late_orders: orders.length, by_reason: byReason, orders };
}

export const adminRouter = Router();

documentRoute({
  method: 'get',
  path: '/api/admin/delays',
  tag: 'Admin',
  summary: 'Late orders from the last 24 hours, with the reason for each',
  auth: true,
  query: sourceQuery,
  response: reportSchema,
});
adminRouter.get('/delays', requireAuth('admin'), async (req, res) => {
  res.json(await delayReport(sourceQuery.parse(req.query).source));
});

documentRoute({
  method: 'get',
  path: '/api/admin/stats',
  tag: 'Admin',
  summary: 'Live numbers for the operations dashboard',
  auth: true,
  query: sourceQuery,
  response: statsSchema,
});
adminRouter.get('/stats', requireAuth('admin'), async (req, res) => {
  res.json(await loadStats(sourceQuery.parse(req.query).source));
});

documentRoute({
  method: 'get',
  path: '/api/admin/offers',
  tag: 'Admin',
  summary: 'The latest dispatch offers',
  auth: true,
  query: sourceQuery,
  response: activitySchema,
});
adminRouter.get('/offers', requireAuth('admin'), async (req, res) => {
  res.json(await loadActivity(sourceQuery.parse(req.query).source));
});

documentRoute({
  method: 'get',
  path: '/api/admin/restaurants',
  tag: 'Admin',
  summary: 'What every restaurant is doing now, and its last 24 hours',
  auth: true,
  response: restaurantsSchema,
});
adminRouter.get('/restaurants', requireAuth('admin'), async (_req, res) => {
  res.json(await monitorRestaurants());
});

documentRoute({
  method: 'get',
  path: '/api/admin/trends',
  tag: 'Admin',
  summary: 'Orders and assign times by hour',
  auth: true,
  query: sourceQuery,
  response: trendsSchema,
});
adminRouter.get('/trends', requireAuth('admin'), async (req, res) => {
  res.json(await loadTrends(sourceQuery.parse(req.query).source));
});

documentRoute({
  method: 'get',
  path: '/api/admin/system',
  tag: 'Admin',
  summary: 'Response times, connections and queue length',
  auth: true,
  response: systemSchema,
});
adminRouter.get('/system', requireAuth('admin'), async (_req, res) => {
  res.json(await loadSystem());
});
