import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import type { Actor } from './helpers.js';
import {
  app,
  closeAll,
  createActors,
  paymentEvent,
  placeOrder,
  post,
  row,
  sendWebhook,
  setStatus,
  sign,
} from './helpers.js';

let customer: Actor;
let otherCustomer: Actor;
let restaurant: Actor;

beforeAll(async () => {
  const actors = await createActors({ restaurants: 1, customers: 2 });
  [customer, otherCustomer] = actors.customers as [Actor, Actor];
  restaurant = actors.restaurants[0]!;
});
afterAll(closeAll);

async function newOrder(): Promise<{ id: string; total: number }> {
  return (await placeOrder(customer, { restaurant_id: restaurant.id }).expect(201)).body;
}
const state = (id: string) => row('SELECT status, payment_status, version FROM orders WHERE id = ?', [id]);
const count = async (table: string, id: string) =>
  (await row(`SELECT COUNT(*) AS n FROM ${table} WHERE order_id = ?`, [id])).n;
const now = () => Math.floor(Date.now() / 1000);

describe('valid events', () => {
  it('marks the order paid, so the restaurant can accept it', async () => {
    const order = await newOrder();
    await setStatus(order.id, restaurant.token, 'ACCEPTED').expect(409);
    const body = paymentEvent(order.id, order.total);
    const res = await sendWebhook(body, sign(body)).expect(200);
    expect(res.body).toEqual({ received: true, duplicate: false, payment_status: 'PAID' });
    await setStatus(order.id, restaurant.token, 'ACCEPTED').expect(200);
  });

  it('checks the raw bytes, whatever the JSON formatting', async () => {
    const order = await newOrder();
    const body = `{ "data": {"amount":${order.total}.0,\n "order_id":"${order.id}"}, "note":"₹é", "type":"payment.succeeded", "id":"evt_${randomUUID()}" }`;
    await sendWebhook(body, sign(body)).expect(200);
    expect((await state(order.id)).payment_status).toBe('PAID');
  });

  it('acknowledges other event types without acting', async () => {
    const order = await newOrder();
    const body = JSON.stringify({ id: 'evt_x', type: 'payment.failed', data: { order_id: order.id, amount: 1 } });
    await sendWebhook(body, sign(body)).expect(200);
    expect((await state(order.id)).payment_status).toBe('PENDING');
  });
});

describe('forged and stale events', () => {
  it('rejects them all and leaves the order unpaid', async () => {
    const order = await newOrder();
    const body = paymentEvent(order.id, order.total);
    const valid = sign(body);
    const forged: [string, string][] = [
      [body, sign(body, now(), 'whsec_wrong_secret')],
      [body.replace(String(order.total), '1'), valid], // changed after signing
      [`${body} `, valid],
      [body, valid.replace(/t=\d+/, `t=${now() + 1}`)], // timestamp not the signed one
      [body, valid.slice(0, -2)],
      [body, valid.replace(/v1=.*/, 'v1=')],
      [body, valid.replace('v1=', 'v0=')],
      [body, 'nonsense'],
    ];
    for (const [sent, signature] of forged) {
      const res = await sendWebhook(sent, signature).expect(401);
      expect(res.body.error.code).toBe('INVALID_SIGNATURE');
    }
    await request(app).post('/api/payments/webhook').type('json').send(body).expect(401);
    for (const t of [now() - 301, now() + 310]) {
      const res = await sendWebhook(body, sign(body, t)).expect(401);
      expect(res.body.error.code).toBe('STALE_SIGNATURE');
    }
    expect((await state(order.id)).payment_status).toBe('PENDING');
    expect(await count('payment_events', order.id)).toBe(0);
    await sendWebhook(body, sign(body, now() - 280)).expect(200);
  });

  it('checks the signature before reading the body', async () => {
    await sendWebhook('not json', 'bad').expect(401);
    await sendWebhook('not json', sign('not json')).expect(400);
    await sendWebhook('', sign('')).expect(400);
    await sendWebhook('null', sign('null')).expect(400);
  });
});

describe('repeated and mismatched events', () => {
  it('applies a replayed event once', async () => {
    const order = await newOrder();
    const body = paymentEvent(order.id, order.total);
    await sendWebhook(body, sign(body)).expect(200);
    const before = await state(order.id);
    for (const signature of [sign(body), sign(body, now() - 5)]) {
      const res = await sendWebhook(body, signature).expect(200);
      expect(res.body.duplicate).toBe(true);
    }
    expect(await state(order.id)).toEqual(before);
    expect(await count('payments', order.id)).toBe(1);
  });

  it('applies one of 15 simultaneous deliveries', async () => {
    const order = await newOrder();
    const body = paymentEvent(order.id, order.total);
    const results = await Promise.all(Array.from({ length: 15 }, () => sendWebhook(body, sign(body))));
    expect(results.map((r) => r.status)).toEqual(Array(15).fill(200));
    expect(results.filter((r) => !r.body.duplicate)).toHaveLength(1);
    expect((await state(order.id)).version).toBe(2);
  });

  it('cannot reuse an event id to pay another order', async () => {
    const [first, second] = [await newOrder(), await newOrder()];
    const id = `evt_${randomUUID()}`;
    const a = paymentEvent(first.id, first.total, id);
    const b = paymentEvent(second.id, second.total, id);
    await sendWebhook(a, sign(a)).expect(200);
    expect((await sendWebhook(b, sign(b)).expect(200)).body.duplicate).toBe(true);
    expect((await state(second.id)).payment_status).toBe('PENDING');
  });

  it('refuses a wrong amount without using up the event id', async () => {
    const order = await newOrder();
    const id = `evt_${randomUUID()}`;
    const wrong = paymentEvent(order.id, order.total - 1, id);
    const res = await sendWebhook(wrong, sign(wrong)).expect(422);
    expect(res.body.error.code).toBe('AMOUNT_MISMATCH');
    const right = paymentEvent(order.id, order.total, id);
    expect((await sendWebhook(right, sign(right)).expect(200)).body.payment_status).toBe('PAID');
  });

  it('returns 404 for an unknown order and 400 for a bad shape', async () => {
    const unknown = paymentEvent(randomUUID(), 100);
    await sendWebhook(unknown, sign(unknown)).expect(404);
    const bad = JSON.stringify({ id: 'e', type: 'payment.succeeded', data: { order_id: 'x' } });
    await sendWebhook(bad, sign(bad)).expect(400);
  });

  it('never leaves a cancelled order paid when payment and cancellation race', async () => {
    for (let i = 0; i < 8; i++) {
      const order = await newOrder();
      const body = paymentEvent(order.id, order.total);
      const [paid, cancelled] = await Promise.all([
        sendWebhook(body, sign(body)),
        setStatus(order.id, customer.token, 'CANCELLED'),
      ]);
      expect([paid.status, cancelled.status]).toEqual([200, 200]);
      expect(await state(order.id)).toMatchObject({ status: 'CANCELLED', payment_status: 'REFUNDED' });
      expect((await row('SELECT refunded_at FROM payments WHERE order_id = ?', [order.id])).refunded_at).not.toBeNull();
    }
  });
});

describe('mock provider', () => {
  let server: Server;
  beforeAll(async () => {
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    config.WEBHOOK_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/payments/webhook`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('pays your own order once, through the real webhook', async () => {
    const order = await newOrder();
    const path = `/api/payments/orders/${order.id}/pay`;
    await post(path, otherCustomer.token).expect(403);
    await post(path, restaurant.token).expect(403);
    expect((await post(path, customer.token).expect(200)).body).toEqual({ payment_status: 'PAID' });
    expect((await post(path, customer.token).expect(409)).body.error.code).toBe('NOT_PAYABLE');
    expect(await count('payment_events', order.id)).toBe(1);
  });

  it('reports a delivery failure', async () => {
    const order = await newOrder();
    const url = config.WEBHOOK_URL;
    config.WEBHOOK_URL = 'http://127.0.0.1:9/';
    try {
      await post(`/api/payments/orders/${order.id}/pay`, customer.token).expect(502);
    } finally {
      config.WEBHOOK_URL = url;
    }
  });
});
