/**
 * Simulates a busy evening using only the public API: customers order and pay, restaurants
 * cook, riders move, answer offers and deliver. Needs EVAL_MODE=true on the server.
 *
 *   npm run simulate                                   200 orders, 100 riders
 *   npm run simulate -- --orders 300 --spread 60       300 orders arriving over a minute
 *   npm run simulate -- --url https://example.com
 *
 * It ends with an error code if an order was assigned twice, a rider went over capacity or
 * an order was not delivered.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:3000' },
    orders: { type: 'string', default: '200' },
    riders: { type: 'string', default: '100' },
    restaurants: { type: 'string', default: '20' },
    capacity: { type: 'string', default: '2' },
    spread: { type: 'string', default: '30' }, // seconds over which orders arrive
    reject: { type: 'string', default: '0.1' }, // share of offers declined
    speed: { type: 'string', default: '250' }, // metres per second, to fit an evening into a minute
    timeout: { type: 'string', default: '180' }, // seconds before giving up
  },
});
const number = (name: Exclude<keyof typeof values, 'url'>) => {
  const n = Number(values[name]);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a number`);
  return n;
};
const ORDERS = number('orders');
const CAPACITY = number('capacity');
const SPEED = number('speed');
const REJECT = number('reject');
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';
const NEAR = { lat: 12.9716, lng: 77.5946 };
const PING_MS = 5000;
const POLL_MS = 1000;
const STREAMS = 20;

type Point = { lat: number; lng: number };
type Actor = { id: string; token: string };
type Carried = { id: string; pickup: Point; delivery: Point; pickedUp: boolean };
const customerOf = new Map<string, Actor>();
const stats = {
  ready: new Map<string, number>(),
  offered: new Map<string, number>(),
  accepted: new Map<string, { rider: string; at: number }>(),
  delivered: new Set<string>(),
  doubles: 0, overCapacity: 0, rejected: 0, refusedAccepts: 0, serverErrors: 0, messages: 0, outOfOrder: 0,
  problems: [] as string[],
};

async function call(method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(values.url + path, {
    method,
    headers: {
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
      ...headers,
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (response.status >= 500) stats.serverErrors++;
  return { status: response.status, body: (await response.json()) as any };
}

async function must(expected: number, ...args: Parameters<typeof call>) {
  const result = await call(...args);
  if (result.status !== expected) {
    throw new Error(`${args[0]} ${args[1]} answered ${result.status}: ${JSON.stringify(result.body)}`);
  }
  return result.body;
}

async function pay(order: { id: string; total: number }) {
  const event = { id: `evt_${randomUUID()}`, type: 'payment.succeeded', data: { order_id: order.id, amount: order.total } };
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${JSON.stringify(event)}`).digest('hex');
  await must(200, 'POST', '/api/payments/webhook', undefined, event, { 'X-Signature': `t=${t},v1=${v1}` });
}

async function placeAndCook(index: number, customer: Actor, restaurant: Actor) {
  await sleep((index / ORDERS) * number('spread') * 1000);
  const order = await must(201, 'POST', '/api/orders', customer.token, { restaurant_id: restaurant.id }, {
    'Idempotency-Key': randomUUID(),
  });
  customerOf.set(order.id, customer);
  if (index < STREAMS) void follow(order.id, customer);
  await pay(order);
  await must(200, 'POST', `/api/orders/${order.id}/status`, restaurant.token, { status: 'ACCEPTED' });
  await must(200, 'POST', `/api/orders/${order.id}/status`, restaurant.token, { status: 'READY' });
  stats.ready.set(order.id, Date.now());
}

/** Watches one order over SSE, as its customer would. */
async function follow(orderId: string, customer: Actor) {
  const response = await fetch(`${values.url}/api/orders/${orderId}/track`, {
    headers: { Authorization: `Bearer ${customer.token}` },
  });
  let buffer = '';
  let version = 0;
  for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const parts = buffer.split('\n\n');
    buffer = parts.pop()!;
    for (const part of parts.filter((p) => p.startsWith('data: '))) {
      const message = JSON.parse(part.slice(6));
      stats.messages++;
      if (message.version < version) stats.outOfOrder++;
      version = message.version;
    }
  }
}

const metres = (a: Point, b: Point) =>
  Math.hypot((b.lat - a.lat) * 111_195, (b.lng - a.lng) * 111_195 * Math.cos((a.lat * Math.PI) / 180));

function moveTowards(from: Point, to: Point, distance: number): Point {
  const total = metres(from, to);
  if (total <= distance) return to;
  const share = distance / total;
  return { lat: from.lat + (to.lat - from.lat) * share, lng: from.lng + (to.lng - from.lng) * share };
}

let finished = false;

async function ride(rider: Actor) {
  const path = `/api/riders/${rider.id}`;
  let position: Point = { lat: NEAR.lat + (Math.random() - 0.5) / 40, lng: NEAR.lng + (Math.random() - 0.5) / 40 };
  const carrying: Carried[] = [];
  let lastPing = 0;
  let lastMove = Date.now();
  await sleep(Math.random() * POLL_MS); // real riders are not synchronised

  while (!finished) {
    const stop = carrying[0];
    const target = stop && (stop.pickedUp ? stop.delivery : stop.pickup);
    if (target) position = moveTowards(position, target, (SPEED * (Date.now() - lastMove)) / 1000);
    lastMove = Date.now();
    if (Date.now() - lastPing >= PING_MS) {
      lastPing = Date.now();
      await must(200, 'POST', `${path}/location`, rider.token, position);
    }
    if (stop && target && metres(position, target) < 1) {
      const status = stop.pickedUp ? 'DELIVERED' : 'PICKED_UP';
      await must(200, 'POST', `/api/orders/${stop.id}/status`, rider.token, { status });
      if (stop.pickedUp) {
        carrying.shift();
        stats.delivered.add(stop.id);
      }
      stop.pickedUp = true;
    }

    const { offers } = await must(200, 'GET', `${path}/offers`, rider.token);
    for (const offer of offers) {
      if (!stats.offered.has(offer.order_id)) stats.offered.set(offer.order_id, Date.now());
      if (Math.random() < REJECT) {
        await call('POST', `${path}/offers/${offer.offer_id}/reject`, rider.token);
        stats.rejected++;
        continue;
      }
      const accept = await call('POST', `${path}/offers/${offer.offer_id}/accept`, rider.token);
      if (accept.status !== 200) {
        stats.refusedAccepts++;
        continue;
      }
      if (stats.accepted.has(offer.order_id)) stats.doubles++;
      stats.accepted.set(offer.order_id, { rider: rider.id, at: Date.now() });
      const order = await must(200, 'GET', `/api/orders/${offer.order_id}`, rider.token);
      carrying.push({
        id: order.id, pickup: order.pickup.location, delivery: order.delivery.location, pickedUp: false,
      });
      if (carrying.length > CAPACITY) stats.overCapacity++;
    }
    await sleep(POLL_MS);
  }
}

/** Asks the server who delivered each order, instead of trusting this script's own records. */
async function verify() {
  for (const [id, customer] of customerOf) {
    const order = await must(200, 'GET', `/api/orders/${id}`, customer.token);
    if (order.status !== 'DELIVERED') stats.problems.push(`${id} is ${order.status} (${order.dispatch_status})`);
    else if (order.rider_id !== stats.accepted.get(id)?.rider) stats.problems.push(`${id} has an unexpected rider`);
    const steps = order.history.map((h: { to: string }) => h.to).join('>');
    if (order.status === 'DELIVERED' && steps !== 'PLACED>ACCEPTED>READY>PICKED_UP>DELIVERED') {
      stats.problems.push(`${id} has history ${steps}`);
    }
  }
}

function percentiles(name: string, samples: number[]) {
  const sorted = samples.sort((a, b) => a - b);
  const at = (p: number) => `${sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? '-'} ms`;
  console.log(`${name.padEnd(24)} p50 ${at(0.5)}, p95 ${at(0.95)}, max ${at(1)}`);
}

const actors = await must(201, 'POST', '/api/eval/actors', undefined, {
  riders: number('riders'),
  restaurants: number('restaurants'),
  customers: ORDERS,
  near: NEAR,
  rider_capacity: CAPACITY,
});
console.log(`${ORDERS} orders over ${values.spread}s, ${values.riders} riders with capacity ${CAPACITY}, on ${values.url}`);

const started = Date.now();
const seconds = () => ((Date.now() - started) / 1000).toFixed(1);
let failure: unknown;
const riding = Promise.all(actors.riders.map(ride)).catch((err: unknown) => (failure = err));
const cooking = Promise.all(
  actors.customers.map((customer: Actor, i: number) =>
    placeAndCook(i, customer, actors.restaurants[i % actors.restaurants.length]),
  ),
).catch((err: unknown) => (failure = err));

while (stats.delivered.size < ORDERS && !failure && Date.now() - started < number('timeout') * 1000) {
  await sleep(1000);
  if (Math.round(Number(seconds())) % 10 === 0) {
    console.log(`${seconds()}s: ready ${stats.ready.size}, assigned ${stats.accepted.size}, delivered ${stats.delivered.size}`);
  }
}
const took = seconds();
finished = true;
await Promise.all([riding, cooking]);
if (failure) throw failure;
await verify();

const since = (times: Map<string, number>) => [...times].map(([id, at]) => at - (stats.ready.get(id) ?? at));
console.log(`\nDelivered                ${stats.delivered.size} of ${ORDERS} in ${took}s`);
console.log(`Double assignments       ${stats.doubles}`);
console.log(`Over capacity            ${stats.overCapacity}`);
console.log(`Offers declined          ${stats.rejected} (moved to another rider)`);
console.log(`Refused accepts          ${stats.refusedAccepts}`);
console.log(`Server errors            ${stats.serverErrors}`);
console.log(`Tracking messages        ${stats.messages} on ${Math.min(STREAMS, ORDERS)} streams, ${stats.outOfOrder} out of order`);
percentiles('Ready to offer seen', since(stats.offered));
percentiles('Ready to accepted', since(new Map([...stats.accepted].map(([id, a]) => [id, a.at]))));
for (const problem of stats.problems.slice(0, 10)) console.log(`PROBLEM ${problem}`);

const ok =
  stats.delivered.size === ORDERS && !stats.doubles && !stats.overCapacity && !stats.serverErrors &&
  !stats.outOfOrder && !stats.problems.length;
console.log(ok ? '\nPASS' : '\nFAIL');
process.exit(ok ? 0 : 1);
