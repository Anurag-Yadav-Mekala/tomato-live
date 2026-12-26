import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { redis } from '../src/redis.js';

const app = createApp();
type Session = { token: string; user: { id: string } };
let owner: Session;
let other: Session;
let customer: Session;

async function register(role: string): Promise<Session> {
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      role,
      name: `Test ${role}`,
      email: `${randomUUID()}@example.test`,
      password: 'correct horse',
      ...(role === 'restaurant' && { address: '1 Main St', location: { lat: 12.97, lng: 77.59 } }),
    })
    .expect(201);
  return res.body;
}

const add = (session: Session, restaurantId: string, body: object) =>
  request(app)
    .post(`/api/restaurants/${restaurantId}/menu`)
    .set('Authorization', `Bearer ${session.token}`)
    .send(body);

beforeAll(async () => {
  [owner, other, customer] = await Promise.all([register('restaurant'), register('restaurant'), register('customer')]);
});
afterAll(async () => {
  await Promise.all([pool.end(), redis.quit()]);
});

describe('menus', () => {
  it('lets the owner add and change items that anyone can read', async () => {
    const item = await add(owner, owner.user.id, { name: 'Idli', price: 5000 }).expect(201);
    expect(item.body).toMatchObject({ name: 'Idli', price: 5000, is_available: true });
    await request(app)
      .patch(`/api/restaurants/${owner.user.id}/menu/${item.body.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ is_available: false })
      .expect(200);
    const menu = await request(app).get(`/api/restaurants/${owner.user.id}/menu`).expect(200);
    expect(menu.body.items).toEqual([{ ...item.body, is_available: false }]);
  });

  it('blocks other roles and other restaurants', async () => {
    const body = { name: 'Idli', price: 5000 };
    await add(customer, owner.user.id, body).expect(403);
    await add(other, owner.user.id, body).expect(403);
    const item = await add(owner, owner.user.id, body).expect(201);
    // Another restaurant cannot reach the item through its own path either.
    await request(app)
      .patch(`/api/restaurants/${other.user.id}/menu/${item.body.id}`)
      .set('Authorization', `Bearer ${other.token}`)
      .send({ price: 1 })
      .expect(404);
  });

  it('rejects bad prices and empty updates', async () => {
    for (const price of [0, -1, 10.5, '100']) {
      await add(owner, owner.user.id, { name: 'Idli', price }).expect(400);
    }
    await request(app)
      .patch(`/api/restaurants/${owner.user.id}/menu/${randomUUID()}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({})
      .expect(400);
  });

  it('returns 404 for unknown and malformed ids', async () => {
    await request(app).get(`/api/restaurants/${randomUUID()}/menu`).expect(404);
    await request(app).get('/api/restaurants/%C3%A9/menu').expect(404);
  });

  it('lists the restaurant', async () => {
    const res = await request(app).get('/api/restaurants').expect(200);
    expect(res.body.restaurants[0]).toHaveProperty('location.lat');
  });
});
