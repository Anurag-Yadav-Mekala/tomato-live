import jwt from 'jsonwebtoken';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { pointNear } from '../src/eval/service.js';
import { redis } from '../src/redis.js';

const app = createApp();
const near = { lat: 12.9716, lng: 77.5946 };
const create = (body: object) => request(app).post('/api/eval/actors').send(body);

afterAll(async () => {
  await Promise.all([pool.end(), redis.quit()]);
});

describe('evaluation actors', () => {
  it('returns exactly the shape in the brief', async () => {
    const { body } = await create({ riders: 2, restaurants: 1, customers: 1, near, rider_capacity: 3 }).expect(201);
    expect(Object.keys(body).sort()).toEqual(['customers', 'restaurants', 'riders']);
    expect(body.riders).toHaveLength(2);
    expect(Object.keys(body.riders[0]).sort()).toEqual(['capacity', 'id', 'token']);
    expect(body.riders[0].capacity).toBe(3);
    expect(Object.keys(body.restaurants[0]).sort()).toEqual(['id', 'token']);
    expect(Object.keys(body.customers[0]).sort()).toEqual(['id', 'token']);

    const menu = await request(app).get(`/api/restaurants/${body.restaurants[0].id}/menu`).expect(200);
    expect(menu.body.items).toHaveLength(3);
    const list = await request(app).get('/api/restaurants').expect(200);
    expect(list.body.restaurants.map((r: { id: string }) => r.id)).not.toContain(body.restaurants[0].id);
  });

  it('issues tokens that work for their own role only', async () => {
    const { body } = await create({ restaurants: 1, customers: 1 }).expect(201);
    const [restaurant, customer] = [body.restaurants[0], body.customers[0]];
    const add = (token: string) =>
      request(app)
        .post(`/api/restaurants/${restaurant.id}/menu`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Tea', price: 1000 });
    await add(restaurant.token).expect(201);
    await add(customer.token).expect(403);
  });

  it('creates accounts without credentials, marked as eval', async () => {
    const { body } = await create({ riders: 1 }).expect(201);
    const [rows] = await pool.query<RowDataPacket[]>('SELECT is_eval, email, password_hash FROM users WHERE id = ?', [
      body.riders[0].id,
    ]);
    expect(rows[0]).toEqual({ is_eval: 1, email: null, password_hash: null });
  });

  it('handles the full evaluation size quickly', async () => {
    const started = Date.now();
    const { body } = await create({ riders: 100, restaurants: 20, customers: 300, near }).expect(201);
    expect(body.customers).toHaveLength(300);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('validates the body', async () => {
    await create({ riders: -1 }).expect(400);
    await create({ riders: 1_000_000 }).expect(400);
    await create({ riders: 1, near: { lat: 200, lng: 0 } }).expect(400);
  });

  it('places actors within the radius', () => {
    for (let i = 0; i < 200; i++) {
      const p = pointNear(near, 1000);
      const dy = (p.lat - near.lat) * 111_320;
      const dx = (p.lng - near.lng) * 111_320 * Math.cos((near.lat * Math.PI) / 180);
      expect(Math.hypot(dx, dy)).toBeLessThan(1001);
    }
  });

  it('disappears, along with its tokens, when EVAL_MODE is off', async () => {
    const { body } = await create({ customers: 1 }).expect(201);
    const { token } = body.customers[0];
    expect(jwt.decode(token)).toMatchObject({ eval: true });

    vi.stubEnv('EVAL_MODE', 'false');
    // The public test secret is refused at startup without EVAL_MODE.
    vi.resetModules();
    await expect(import('../src/config.js')).rejects.toThrow(/public test secret/);
    vi.stubEnv('WEBHOOK_SECRET', 'a-private-webhook-secret');
    vi.resetModules();
    const offApp = (await import('../src/app.js')).createApp();
    const off = { pool: (await import('../src/db.js')).pool, redis: (await import('../src/redis.js')).redis };
    try {
      await request(offApp).post('/api/eval/actors').send({ customers: 1 }).expect(404);
      await request(offApp).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
      const doc = await request(offApp).get('/docs/openapi.json').expect(200);
      expect(doc.body.paths['/api/eval/actors']).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
      await Promise.all([off.pool.end(), off.redis.quit()]);
    }
  });
});
