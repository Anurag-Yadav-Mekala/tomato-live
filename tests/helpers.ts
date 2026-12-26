import { randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth/tokens.js';
import { pool } from '../src/db.js';
import { redis } from '../src/redis.js';

export const app = createApp();

export type Actor = { id: string; token: string };
export type Actors = { riders: Actor[]; restaurants: Actor[]; customers: Actor[] };

export async function closeAll() {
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

export async function row(sql: string, values: unknown[]): Promise<RowDataPacket> {
  const [rows] = await pool.query<RowDataPacket[]>(sql, values);
  if (!rows[0]) throw new Error('Expected a row');
  return rows[0];
}
