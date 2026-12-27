import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { signToken } from '../src/auth/tokens.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { dispatchOrder } from '../src/dispatch/dispatcher.js';
import { redis } from '../src/redis.js';
import { listenerCount, publishOrderChange } from '../src/tracking/events.js';
import { closeAllStreams } from '../src/tracking/stream.js';
import type { Tracking } from '../src/tracking/snapshot.js';
import { answer, offersOf, scene } from './dispatch-helpers.js';
import type { Actor } from './helpers.js';
import { adminToken, app, closeAll, pay, placeOrder, post, row, setStatus } from './helpers.js';

type Message = Tracking & { type: string };
let server: Server;
let base: string;
const open: AbortController[] = [];

beforeAll(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  config.TRACKING_HEARTBEAT_SECONDS = 15;
  for (const stream of open.splice(0)) stream.abort();
  // Every closed stream must give up its subscriptions.
  await vi.waitFor(() => expect(listenerCount()).toBe(0));
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closeAll();
});

async function track(orderId: string, token: string, query = false) {
  const controller = new AbortController();
  open.push(controller);
  const path = `${base}/api/orders/${orderId}/track`;
  const response = query
    ? await fetch(`${path}?token=${token}`, { signal: controller.signal })
    : await fetch(path, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
  const messages: Message[] = [];
  let raw = '';
  let ended = false;
  if (response.ok) {
    void (async () => {
      let buffer = '';
      for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
        raw += chunk;
        buffer += chunk;
        const parts = buffer.split('\n\n');
        buffer = parts.pop()!;
        for (const part of parts) if (part.startsWith('data: ')) messages.push(JSON.parse(part.slice(6)));
      }
      ended = true;
    })().catch(() => {});
  } else {
    await response.arrayBuffer();
  }
  return {
    response,
    messages,
    raw: () => raw,
    ended: () => ended,
    close: () => controller.abort(),
    until: (check: (m: Message) => boolean) =>
      vi.waitFor(
        () => {
          const found = messages.findLast(check);
          if (!found) throw new Error(`Not seen. Last: ${JSON.stringify(messages.at(-1))}`);
          return found;
        },
        { timeout: 3000, interval: 10 },
      ),
  };
}

const ping = (rider: Actor, location: { lat: number; lng: number }) =>
  post(`/api/riders/${rider.id}/location`, rider.token, location).expect(200);

/** A READY order with its rider assigned. */
async function assignedOrder() {
  const s = await scene([500]);
  const id = await s.readyOrder();
  await dispatchOrder(id);
  const [offer] = await offersOf(s.riders[0]!);
  await answer(s.riders[0]!, offer!.offer_id).expect(200);
  const o = await row('SELECT delivery_lat AS lat, delivery_lng AS lng FROM orders WHERE id = ?', [id]);
  return { ...s, id, rider: s.riders[0]!, home: { lat: o.lat as number, lng: o.lng as number } };
}

it('follows an order from placement to delivery', async () => {
  const { riders, restaurant, customer } = await scene([500]);
  const rider = riders[0]!;
  const { id } = (await placeOrder(customer, { restaurant_id: restaurant.id }).expect(201)).body;
  const stream = await track(id, customer.token);
  expect(stream.response.headers.get('content-type')).toContain('text/event-stream');
  const first = await stream.until((m) => m.status === 'PLACED');
  expect(first).toMatchObject({ type: 'snapshot', rider_id: null, eta_basis: 'plan', eta_unavailable_reason: null });
  expect(first.eta_seconds).toBeGreaterThan(600);

  await pay(id);
  await setStatus(id, restaurant.token, 'ACCEPTED').expect(200);
  await stream.until((m) => m.status === 'ACCEPTED');
  await setStatus(id, restaurant.token, 'READY').expect(200);
  await stream.until((m) => m.dispatch_status === 'SEARCHING' && m.eta_basis === 'plan');
  await dispatchOrder(id);
  const [offer] = await offersOf(rider);
  await answer(rider, offer!.offer_id).expect(200);
  const assigned = await stream.until((m) => m.dispatch_status === 'ASSIGNED');
  expect(assigned).toMatchObject({ rider_id: rider.id, rider_online: true, type: 'status', eta_basis: 'route' });
  expect(assigned.eta_seconds).toBeGreaterThan(60);

  await setStatus(id, rider.token, 'PICKED_UP').expect(200);
  await stream.until((m) => m.status === 'PICKED_UP');
  const home = await row('SELECT delivery_lat AS lat, delivery_lng AS lng FROM orders WHERE id = ?', [id]);
  const etas: number[] = [];
  for (const km of [3, 2, 1, 0]) {
    const lat = home.lat + (km * 1000) / 111_195;
    await ping(rider, { lat, lng: home.lng });
    const m = await stream.until((x) => x.type === 'location' && Math.abs(x.rider_location!.lat - lat) < 1e-4);
    etas.push(m.eta_seconds!);
  }
  expect(etas[0]).toBeGreaterThan(550);
  expect(etas).toEqual([...etas].sort((a, b) => b - a));
  expect(etas.at(-1)).toBeLessThan(3);

  await setStatus(id, rider.token, 'DELIVERED').expect(200);
  const last = await stream.until((m) => m.status === 'DELIVERED');
  expect(last).toMatchObject({ rider_location: null, eta_seconds: null, eta_unavailable_reason: 'ORDER_FINISHED' });
  await vi.waitFor(() => expect(stream.ended()).toBe(true));
  const versions = stream.messages.map((m) => m.version);
  expect(versions).toEqual([...versions].sort((a, b) => a - b));
});

describe('changing conditions', () => {
  it('reports a silent rider as offline without an ETA, and recovers on the next ping', async () => {
    config.TRACKING_HEARTBEAT_SECONDS = 0.1;
    const { id, rider, customer, home } = await assignedOrder();
    const stream = await track(id, customer.token);
    await stream.until((m) => m.eta_seconds !== null);
    await redis.zadd('riders:seen', Date.now() - 61_000, rider.id);
    const offline = await stream.until((m) => m.rider_online === false);
    expect(offline).toMatchObject({ rider_id: rider.id, eta_seconds: null, eta_unavailable_reason: 'RIDER_OFFLINE' });
    expect(offline.rider_location).not.toBeNull();
    await ping(rider, home);
    await vi.waitFor(() => expect(stream.messages.at(-1)).toMatchObject({ rider_online: true }));
    expect(stream.raw()).toContain(': heartbeat');
  });

  it('starts from the current state after a reconnect', async () => {
    const { id, rider, customer } = await assignedOrder();
    const first = await track(id, customer.token);
    const before = await first.until((m) => m.dispatch_status === 'ASSIGNED');
    first.close();
    await setStatus(id, rider.token, 'PICKED_UP').expect(200);
    const second = await track(id, customer.token);
    const snapshot = await second.until(() => true);
    expect(snapshot).toMatchObject({ type: 'snapshot', status: 'PICKED_UP' });
    expect(snapshot.version).toBeGreaterThan(before.version);
  });

  it('finds a change whose message was lost', async () => {
    config.TRACKING_HEARTBEAT_SECONDS = 0.2;
    const { id, customer } = await assignedOrder();
    const stream = await track(id, customer.token);
    await stream.until(() => true);
    await pool.query("UPDATE orders SET status = 'PICKED_UP', version = version + 1 WHERE id = ?", [id]);
    await stream.until((m) => m.status === 'PICKED_UP');
  });

  it('keeps states in order under a burst, and tells every viewer', async () => {
    const { id, rider, restaurant, customer, home } = await assignedOrder();
    const streams = await Promise.all(
      [customer.token, restaurant.token, rider.token, adminToken].map((token) => track(id, token)),
    );
    for (const s of streams) await s.until(() => true);
    await Promise.all([
      ...Array.from({ length: 30 }, (_, i) => ping(rider, { lat: home.lat + i / 1e4, lng: home.lng })),
      ...Array.from({ length: 30 }, () => publishOrderChange(id)),
      setStatus(id, rider.token, 'PICKED_UP').expect(200),
    ]);
    await setStatus(id, rider.token, 'DELIVERED').expect(200);
    for (const s of streams) {
      await s.until((m) => m.status === 'DELIVERED');
      const versions = s.messages.map((m) => m.version);
      expect(versions).toEqual([...versions].sort((a, b) => a - b));
      expect(s.messages.at(-1)!.status).toBe('DELIVERED');
    }
  });

  it('shows nothing about other riders or orders', async () => {
    const mine = await assignedOrder();
    const theirs = await assignedOrder();
    const stream = await track(mine.id, mine.customer.token);
    await stream.until(() => true);
    await ping(theirs.rider, theirs.home);
    await setStatus(theirs.id, theirs.rider.token, 'PICKED_UP').expect(200);
    await ping(mine.rider, mine.home);
    await stream.until((m) => m.type === 'location');
    expect(stream.messages.every((m) => m.order_id === mine.id && m.rider_id === mine.rider.id)).toBe(true);
    expect(stream.messages).toHaveLength(2);
  });

  it('ends streams on shutdown', async () => {
    const { id, customer } = await assignedOrder();
    const stream = await track(id, customer.token);
    await stream.until(() => true);
    closeAllStreams();
    await vi.waitFor(() => expect(stream.ended()).toBe(true));
  });
});

describe('access', () => {
  it('allows participants only', async () => {
    const { id } = await assignedOrder();
    const other = await scene([100]);
    const status = async (orderId: string, token: string) => (await track(orderId, token)).response.status;
    expect(await status(id, 'nonsense')).toBe(401);
    for (const actor of [other.customer, other.restaurant, other.riders[0]!]) {
      expect(await status(id, actor.token)).toBe(403);
    }
    expect(await status(randomUUID(), adminToken)).toBe(404);
  });

  it('accepts a token in the URL from eval actors only', async () => {
    const { id, customer } = await assignedOrder();
    const stream = await track(id, customer.token, true);
    expect(stream.response.status).toBe(200);
    // The same customer with an ordinary login token is refused in the URL and accepted in the header.
    const ordinary = signToken({ id: customer.id, role: 'customer', isEval: false });
    expect((await track(id, ordinary, true)).response.status).toBe(401);
    expect((await track(id, ordinary)).response.status).toBe(200);
  });
});
