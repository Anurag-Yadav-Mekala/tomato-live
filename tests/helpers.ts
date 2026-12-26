import { createHmac, randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth/tokens.js';
import { pool } from '../src/db.js';
import { dispatchQueue } from '../src/dispatch/queue.js';
import { redis } from '../src/redis.js';
import { closeSubscriber } from '../src/tracking/events.js';

export const app = createApp();

export type Actor = { id: string; token: string };
export type Actors = { riders: Actor[]; restaurants: Actor[]; customers: Actor[] };

export async function closeAll() {
  closeSubscriber();
  await dispatchQueue.close();
  await Promise.all([pool.end(), redis.quit()]);
}

export async function createActors(body: object): Promise<Actors> {
  return (await request(app).post('/api/eval/actors').send(body).expect(201)).body;
}

export const adminToken = signToken({ id: randomUUID(), role: 'admin', isEval: false });

export const get = (path: string, token: string) =>
  request(app).get(path).set('Authorization', `Bearer ${token}`);

export const post = (path: string, token: string, body: object = {}) =>
  request(app).post(path).set('Authorization', `Bearer ${token}`).send(body);

export const placeOrder = (customer: Actor, body: object, key: string = randomUUID()) =>
  post('/api/orders', customer.token, body).set('Idempotency-Key', key);

export const setStatus = (orderId: string, token: string, status: string) =>
  post(`/api/orders/${orderId}/status`, token, { status });

const now = () => Math.floor(Date.now() / 1000);

/** Signs independently of the code under test, exactly as the brief describes. */
export function sign(body: string, t: number | string = now(), secret = 'whsec_aiopen_r2_test') {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

export const sendWebhook = (body: string, signature: string) =>
  request(app)
    .post('/api/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Signature', signature)
    .send(body);

export const paymentEvent = (orderId: string, amount: number, id: string = `evt_${randomUUID()}`) =>
  JSON.stringify({ id, type: 'payment.succeeded', data: { order_id: orderId, amount } });

/** Pays an order through the webhook. */
export async function pay(orderId: string) {
  const { total } = await row('SELECT total FROM orders WHERE id = ?', [orderId]);
  const body = paymentEvent(orderId, total);
  await sendWebhook(body, sign(body)).expect(200);
}

export async function row(sql: string, values: unknown[]): Promise<RowDataPacket> {
  const [rows] = await pool.query<RowDataPacket[]>(sql, values);
  if (!rows[0]) throw new Error('Expected a row');
  return rows[0];
}
