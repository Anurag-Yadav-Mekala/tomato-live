import type { Response } from 'express';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { orderChannel, riderChannel, subscribe } from './events.js';
import { buildTracking, loadTrackedOrder } from './snapshot.js';
import type { TrackedOrder } from './snapshot.js';

/** Clients reconnect after this long, which also checks their token again. */
export const MAX_STREAM_MS = 60 * 60_000;

/** Every open event stream, including the notification streams. */
export const openStreams = new Set<() => void>();

/** Ends every stream, so the server can shut down. Clients reconnect on their own. */
export function closeAllStreams() {
  for (const close of openStreams) close();
}

export function startEvents(res: Response) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no', // tells proxies not to hold messages back
  });
  res.write('retry: 3000\n\n');
}

/**
 * Sends the full current state now and after every change, as Server-Sent Events.
 * It subscribes before the first read, so nothing is missed in between.
 */
export async function streamTracking(res: Response, orderId: string) {
  const cleanups: (() => void)[] = [];
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    openStreams.delete(close);
    for (const cleanup of cleanups) cleanup();
    if (res.headersSent) res.end();
  };
  const listen = async (channel: string, kind: 'order' | 'location') => {
    const unsubscribe = await subscribe(channel, () => refresh(kind));
    if (closed) unsubscribe();
    else cleanups.push(unsubscribe);
  };

  let order: TrackedOrder | undefined;
  let sent = { version: 0, content: '' };

  const update = async (kind: 'order' | 'location') => {
    if (!order || kind === 'order') {
      const previousRider = order?.rider_id;
      order = await loadTrackedOrder(orderId);
      if (order.rider_id && order.rider_id !== previousRider) await listen(riderChannel(order.rider_id), 'location');
    }
    const { updated_at, eta_at, ...content } = await buildTracking(order);
    const serialized = JSON.stringify(content);
    // A slow reader skips states. Each message is complete, so the next one catches them up.
    if (closed || serialized === sent.content || res.writableNeedDrain) return;
    const type = sent.version === 0 ? 'snapshot' : order.version > sent.version || !content.rider_location ? 'status' : 'location';
    sent = { version: order.version, content: serialized };
    res.write(`data: ${JSON.stringify({ type, ...content, eta_at, updated_at })}\n\n`);
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED') close();
  };

  // One update at a time, so states go out in order. Changes during an update are merged.
  let waiting: 'order' | 'location' | null = null;
  let running = false;
  async function refresh(kind: 'order' | 'location') {
    if (kind === 'order' || !waiting) waiting = kind;
    if (running) return;
    running = true;
    try {
      while (waiting && !closed) {
        const next: 'order' | 'location' = waiting;
        waiting = null;
        await update(next);
      }
    } catch (err) {
      logger.error({ err, order_id: orderId }, 'tracking stream failed');
      close(); // the client reconnects and starts from a fresh snapshot
    } finally {
      running = false;
    }
  }

  res.on('close', close);
  openStreams.add(close);
  try {
    await listen(orderChannel(orderId), 'order');
  } catch (err) {
    close();
    throw err;
  }
  if (closed) return;

  startEvents(res);

  // The heartbeat keeps the connection open, notices riders going offline and covers lost messages.
  const heartbeat = setInterval(() => {
    if (!res.writableNeedDrain) res.write(': heartbeat\n\n');
    void refresh('order');
  }, config.TRACKING_HEARTBEAT_SECONDS * 1000);
  const lifetime = setTimeout(close, MAX_STREAM_MS);
  cleanups.push(() => clearInterval(heartbeat), () => clearTimeout(lifetime));
  await refresh('order');
}
