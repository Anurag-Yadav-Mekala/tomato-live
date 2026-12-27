import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db.js';
import { dispatchQueue } from '../dispatch/queue.js';
import { requestMetrics } from '../metrics.js';
import { redis } from '../redis.js';
import { openStreams } from '../tracking/stream.js';
import { fromSource } from './queries.js';
import type { Source } from './queries.js';

export const restaurantsSchema = z.object({
  restaurants: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      address: z.string(),
      phone: z.string().nullable(),
      is_open: z.boolean(),
      prep_minutes: z.number().int(),
      to_accept: z.number().int().meta({ description: 'Paid orders waiting for an answer' }),
      preparing: z.number().int(),
      ready: z.number().int(),
      orders_today: z.number().int().meta({ description: 'Last 24 hours' }),
      cancelled_today: z.number().int(),
      sales_today: z.number().int().meta({ description: 'Paise' }),
      average_prep_minutes: z.number().nullable(),
    }),
  ),
});

/** What every real and demo restaurant is doing now, the busiest first. */
export async function monitorRestaurants(): Promise<z.infer<typeof restaurantsSchema>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT r.id, r.name, r.address, u.phone, r.is_open, r.prep_minutes,
            COALESCE(SUM(o.status = 'PLACED' AND o.payment_status = 'PAID'), 0) AS to_accept,
            COALESCE(SUM(o.status = 'ACCEPTED'), 0) AS preparing, COALESCE(SUM(o.status = 'READY'), 0) AS ready,
            COUNT(o.id) AS orders, COALESCE(SUM(o.status = 'CANCELLED'), 0) AS cancelled,
            COALESCE(SUM(IF(o.payment_status = 'PAID', o.total, 0)), 0) AS sales,
            AVG(TIMESTAMPDIFF(SECOND, h.created_at, o.ready_at)) / 60 AS prep
     FROM restaurants r JOIN users u ON u.id = r.id
     LEFT JOIN orders o ON o.restaurant_id = r.id AND o.created_at > NOW(3) - INTERVAL 24 HOUR
     LEFT JOIN order_status_history h ON h.order_id = o.id AND h.to_status = 'ACCEPTED'
     WHERE NOT u.is_eval GROUP BY r.id, u.phone ORDER BY orders DESC, r.name LIMIT 200`,
  );
  return {
    restaurants: rows.map((r) => ({
      id: r.id,
      name: r.name,
      address: r.address,
      phone: r.phone,
      is_open: Boolean(r.is_open),
      prep_minutes: r.prep_minutes,
      to_accept: Number(r.to_accept),
      preparing: Number(r.preparing),
      ready: Number(r.ready),
      orders_today: r.orders,
      cancelled_today: Number(r.cancelled),
      sales_today: Number(r.sales),
      average_prep_minutes: r.prep === null ? null : Number(Number(r.prep).toFixed(1)),
    })),
  };
}

export const trendsSchema = z.object({
  hours: z
    .array(
      z.object({
        start: z.iso.datetime(),
        orders: z.number().int(),
        delivered: z.number().int(),
        average_assign_seconds: z.number().nullable(),
      }),
    )
    .meta({ description: 'The last 24 hours, oldest first' }),
});

const HOUR_MS = 3_600_000;

/** Orders by the hour they were placed in, and how long finding a rider took. */
export async function loadTrends(source?: Source): Promise<z.infer<typeof trendsSchema>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT FLOOR(UNIX_TIMESTAMP(o.created_at) / 3600) AS hour, COUNT(*) AS orders,
            SUM(o.status = 'DELIVERED') AS delivered,
            AVG(TIMESTAMPDIFF(MICROSECOND, o.ready_at, f.responded_at)) / 1e6 AS assign
     FROM orders o LEFT JOIN rider_offers f ON f.order_id = o.id AND f.status = 'ACCEPTED'
     WHERE o.created_at > NOW(3) - INTERVAL 24 HOUR ${fromSource(source)} GROUP BY hour`,
  );
  const byHour = new Map(rows.map((r) => [Number(r.hour), r]));
  const current = Math.floor(Date.now() / HOUR_MS);
  return {
    hours: Array.from({ length: 24 }, (_, i) => {
      const hour = current - 23 + i;
      const row = byHour.get(hour);
      return {
        start: new Date(hour * HOUR_MS).toISOString(),
        orders: row?.orders ?? 0,
        delivered: Number(row?.delivered ?? 0),
        average_assign_seconds: row?.assign == null ? null : Number(Number(row.assign).toFixed(1)),
      };
    }),
  };
}

export const systemSchema = z.object({
  api: z
    .object({
      requests: z.number().int(),
      server_errors: z.number().int(),
      p50_ms: z.number().nullable(),
      p95_ms: z.number().nullable(),
      uptime_seconds: z.number().int(),
      memory_mb: z.number().int(),
      live_connections: z.number().int(),
    })
    .meta({ description: 'This API process. Requests cover the last 5 minutes' }),
  mysql_ms: z.number().nullable().meta({ description: 'Round trip, or null when unreachable' }),
  redis_ms: z.number().nullable(),
  queue: z.object({
    waiting: z.number().int(),
    active: z.number().int(),
    delayed: z.number().int().meta({ description: 'Offers waiting for their time limit' }),
    failed: z.number().int().meta({ description: 'Last 24 hours' }),
    workers: z.number().int(),
  }),
});

async function time(check: () => Promise<unknown>): Promise<number | null> {
  const start = performance.now();
  try {
    await check();
    return Math.round((performance.now() - start) * 10) / 10;
  } catch {
    return null;
  }
}

export async function loadSystem(): Promise<z.infer<typeof systemSchema>> {
  const [mysql, redisMs, jobs, workers] = await Promise.all([
    time(() => pool.query('SELECT 1')),
    time(() => redis.ping()),
    dispatchQueue.getJobCounts('waiting', 'active', 'delayed', 'failed'),
    dispatchQueue.getWorkersCount(),
  ]);
  return {
    api: {
      ...requestMetrics(),
      uptime_seconds: Math.round(process.uptime()),
      memory_mb: Math.round(process.memoryUsage.rss() / 1_048_576),
      live_connections: openStreams.size,
    },
    mysql_ms: mysql,
    redis_ms: redisMs,
    queue: {
      waiting: jobs.waiting ?? 0,
      active: jobs.active ?? 0,
      delayed: jobs.delayed ?? 0,
      failed: jobs.failed ?? 0,
      workers,
    },
  };
}
