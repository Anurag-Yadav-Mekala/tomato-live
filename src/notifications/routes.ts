import { Router } from 'express';
import type { Response } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/tokens.js';
import type { AuthUser } from '../auth/tokens.js';
import { config } from '../config.js';
import { pool } from '../db.js';
import { documentRoute, registry } from '../openapi.js';
import { subscribe } from '../tracking/events.js';
import { MAX_STREAM_MS, openStreams, startEvents } from '../tracking/stream.js';
import { OPS_CHANNEL, notificationSchema, userChannel } from './notify.js';
import type { Notification } from './notify.js';

export const notificationRouter = Router();

const ownerColumn = { customer: 'customer_id', restaurant: 'restaurant_id', rider: 'rider_id' } as const;

/** The latest status changes of this user's orders. The status history already records them all. */
async function recent(user: AuthUser): Promise<Notification[]> {
  const mine = user.role === 'admin' ? 'NOT c.is_eval' : `o.${ownerColumn[user.role]} = ?`;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT h.to_status, h.order_id, h.created_at, r.name FROM (
       SELECT o.id, o.restaurant_id FROM orders o JOIN users c ON c.id = o.customer_id
       WHERE ${mine} ORDER BY o.created_at DESC LIMIT 20
     ) o JOIN order_status_history h ON h.order_id = o.id JOIN restaurants r ON r.id = o.restaurant_id
     ORDER BY h.created_at DESC, h.id DESC LIMIT 20`,
    user.role === 'admin' ? [] : [user.id],
  );
  return rows.map((r) => ({
    event: r.to_status, order_id: r.order_id, restaurant_name: r.name, at: r.created_at.toISOString(),
  }));
}

documentRoute({
  method: 'get',
  path: '/api/notifications',
  tag: 'Notifications',
  summary: 'The latest changes to your orders, newest first',
  auth: true,
  response: z.object({ notifications: z.array(notificationSchema) }),
});
notificationRouter.get('/', requireAuth(), async (_req, res) => {
  res.json({ notifications: await recent(currentUser(res)) });
});

async function stream(res: Response, user: AuthUser) {
  let unsubscribe: (() => void) | undefined;
  let heartbeat: NodeJS.Timeout | undefined;
  let lifetime: NodeJS.Timeout | undefined;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    openStreams.delete(close);
    unsubscribe?.();
    clearInterval(heartbeat);
    clearTimeout(lifetime);
    if (res.headersSent) res.end();
  };
  res.on('close', close);
  openStreams.add(close);
  try {
    unsubscribe = await subscribe(user.role === 'admin' ? OPS_CHANNEL : userChannel(user.id), (message) => {
      if (res.headersSent && !res.writableNeedDrain) res.write(`data: ${message}\n\n`);
    });
  } catch (err) {
    close();
    throw err;
  }
  if (closed) return unsubscribe();
  startEvents(res);
  heartbeat = setInterval(() => {
    if (!res.writableNeedDrain) res.write(': heartbeat\n\n');
  }, config.TRACKING_HEARTBEAT_SECONDS * 1000);
  lifetime = setTimeout(close, MAX_STREAM_MS);
}

registry.registerPath({
  method: 'get',
  path: '/api/notifications/stream',
  tags: ['Notifications'],
  summary: 'Hear about changes to your orders as they happen (Server-Sent Events)',
  description: 'Each `data:` line is one notification. Reload what you show when one arrives, and after reconnecting.',
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: 'An event stream', content: { 'text/event-stream': { schema: notificationSchema } } },
    401: { description: 'Missing or invalid token' },
  },
});
notificationRouter.get('/stream', requireAuth(), async (_req, res) => {
  await stream(res, currentUser(res));
});
