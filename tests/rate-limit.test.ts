import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { signToken } from '../src/auth/tokens.js';
import { config } from '../src/config.js';
import { redis } from '../src/redis.js';
import { app, closeAll, createActors, get, post } from './helpers.js';

afterAll(closeAll);

const customer = () => signToken({ id: randomUUID(), role: 'customer', isEval: false });
/** Uses up this minute's allowance for a key without sending every request. */
const preset = (key: string, used: number) =>
  redis.set(`limit:${key}:${Math.floor(Date.now() / 60_000)}`, used, 'EX', 60);

describe('rate limits', () => {
  it('refuses an account after its allowance, and tells it when to return', async () => {
    const id = randomUUID();
    const token = signToken({ id, role: 'customer', isEval: false });
    await preset(`user:${id}`, 239);
    const last = await get('/api/orders', token).expect(200);
    expect(last.headers).toMatchObject({ 'ratelimit-limit': '240', 'ratelimit-remaining': '0' });
    const refused = await get('/api/orders', token).expect(429);
    expect(refused.body.error.code).toBe('RATE_LIMITED');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(60);
    // Someone else is not affected.
    await get('/api/orders', customer()).expect(200);
  });

  it('never holds back evaluation actors at simulator speed', async () => {
    const { riders } = await createActors({ riders: 1 });
    const rider = riders[0]!;
    await preset(`user:${rider.id}`, 20_000);
    await post(`/api/riders/${rider.id}/location`, rider.token, { lat: 1, lng: 1 }).expect(200);
  });

  it('limits login attempts per account, not per network', async () => {
    const limit = config.IP_REQUESTS_PER_MINUTE;
    config.IP_REQUESTS_PER_MINUTE = 3;
    const attempt = (email: string) => request(app).post('/api/auth/login').send({ email, password: 'x' });
    try {
      const email = `${randomUUID()}@example.test`;
      const statuses = [];
      // Up to 7 attempts, in case the minute changes on the way.
      for (let i = 0; i < 7; i++) statuses.push((await attempt(email)).status);
      expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
      expect(statuses).toContain(429);
      await attempt(`${randomUUID()}@example.test`).expect(401);
    } finally {
      config.IP_REQUESTS_PER_MINUTE = limit;
    }
  });

  it('uses the address header of the host when one is configured', async () => {
    const limit = config.IP_REQUESTS_PER_MINUTE;
    config.IP_REQUESTS_PER_MINUTE = 1;
    config.CLIENT_IP_HEADER = 'x-real-ip';
    const email = `${randomUUID()}@example.test`;
    const attempt = (ip: string) =>
      request(app).post('/api/auth/login').set('X-Real-IP', ip).send({ email, password: 'x' });
    try {
      // Up to 3 attempts, in case the minute changes on the way.
      const statuses = [];
      for (let i = 0; i < 3; i++) statuses.push((await attempt('203.0.113.1')).status);
      expect(statuses).toContain(429);
      await attempt('203.0.113.2').expect(401);
    } finally {
      config.IP_REQUESTS_PER_MINUTE = limit;
      config.CLIENT_IP_HEADER = undefined;
    }
  });

  it('lets an evaluator create actors one by one', async () => {
    const limit = config.IP_REQUESTS_PER_MINUTE;
    config.IP_REQUESTS_PER_MINUTE = 1;
    try {
      for (let i = 0; i < 5; i++) await createActors({ riders: 1 });
    } finally {
      config.IP_REQUESTS_PER_MINUTE = limit;
    }
  });

  it('limits support questions for everyone', async () => {
    const { customers } = await createActors({ customers: 1 });
    const { id, token } = customers[0]!;
    await preset(`support:${id}`, config.EVAL_SUPPORT_REQUESTS_PER_MINUTE);
    await post('/api/support/ask', token, { question: 'where is my order' }).expect(429);
    await get('/api/orders', token).expect(200);
  });

  it('keeps serving when the counter fails', async () => {
    const broken = vi.spyOn(redis, 'multi').mockImplementationOnce(() => {
      throw new Error('redis is down');
    });
    await get('/api/orders', customer()).expect(200);
    broken.mockRestore();
  });
});
