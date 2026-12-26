import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { redis } from '../src/redis.js';

const app = createApp();

afterAll(async () => {
  await Promise.all([pool.end(), redis.quit()]);
});

describe('foundation', () => {
  it('reports healthy dependencies', async () => {
    const res = await request(app).get('/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', mysql: true, redis: true });
  });

  it('serves the OpenAPI document and the docs page', async () => {
    const doc = await request(app).get('/docs/openapi.json').expect(200);
    expect(doc.body.openapi).toBe('3.1.0');
    expect(doc.body.paths['/health']).toBeDefined();
    const page = await request(app).get('/docs/').expect(200);
    expect(page.text).toContain('swagger-ui');
  });

  it('uses the error format for unknown routes', async () => {
    const res = await request(app).get('/api/nope').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.request_id).toBe(res.headers['x-request-id']);
  });

  it('uses the error format for malformed and oversized JSON', async () => {
    const bad = await request(app).post('/api/x').type('json').send('{"a":').expect(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
    const big = await request(app).post('/api/x').send({ a: 'x'.repeat(200_000) }).expect(413);
    expect(big.body.error.code).toBe('BODY_TOO_LARGE');
  });
});
