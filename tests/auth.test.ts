import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { RowDataPacket } from 'mysql2/promise';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { seedAdmin } from '../src/auth/service.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { redis } from '../src/redis.js';

const app = createApp();
const password = 'correct horse';
const newEmail = () => `${randomUUID()}@example.test`;
const me = (token: string) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);

afterAll(async () => {
  await Promise.all([pool.end(), redis.quit()]);
});

describe('registration and login', () => {
  it.each([
    { role: 'customer' },
    { role: 'rider' },
    { role: 'restaurant', address: '1 Main St', location: { lat: 12.97, lng: 77.59 } },
  ])('registers a $role, logs in and reads the profile', async (fields) => {
    const email = newEmail();
    const created = await request(app)
      .post('/api/auth/register')
      .send({ ...fields, name: 'Asha', email: email.toUpperCase(), password })
      .expect(201);
    expect(created.body.user).toMatchObject({ role: fields.role, email });
    expect(JSON.stringify(created.body)).not.toContain('password');

    const session = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
    const profile = await me(session.body.token).expect(200);
    expect(profile.body).toEqual(created.body.user);
  });

  it('refuses admin sign-up and invalid fields', async () => {
    const admin = await request(app)
      .post('/api/auth/register')
      .send({ role: 'admin', name: 'x', email: newEmail(), password })
      .expect(400);
    expect(admin.body.error.code).toBe('VALIDATION_ERROR');
    const bad = await request(app)
      .post('/api/auth/register')
      .send({ role: 'customer', name: '', email: 'nope', password: 'short' })
      .expect(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(['email', 'name', 'password']);
    await request(app).post('/api/auth/register').expect(400);
  });

  it('allows only one of many concurrent sign-ups with the same email', async () => {
    const body = { role: 'rider', name: 'x', email: newEmail(), password };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post('/api/auth/register').send(body)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
  });

  it('gives the same answer for an unknown email and a wrong password', async () => {
    const email = newEmail();
    await request(app).post('/api/auth/register').send({ role: 'rider', name: 'x', email, password }).expect(201);
    const wrong = await request(app).post('/api/auth/login').send({ email, password: 'wrong one' }).expect(401);
    const unknown = await request(app).post('/api/auth/login').send({ email: newEmail(), password }).expect(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error.code).toBe(wrong.body.error.code);
  });

  it('seeds one admin, who can log in', async () => {
    config.ADMIN_EMAIL = newEmail();
    config.ADMIN_PASSWORD = 'a long admin password';
    await seedAdmin();
    await seedAdmin();
    const [rows] = await pool.query<RowDataPacket[]>('SELECT role FROM users WHERE email = ?', [config.ADMIN_EMAIL]);
    expect(rows).toEqual([{ role: 'admin' }]);
    await request(app)
      .post('/api/auth/login')
      .send({ email: config.ADMIN_EMAIL, password: config.ADMIN_PASSWORD })
      .expect(200);
  });
});

describe('tokens', () => {
  const claims = { sub: randomUUID(), role: 'customer' };

  it('refuses missing, forged, unsigned and expired tokens', async () => {
    await request(app).get('/api/auth/me').expect(401);
    await me(jwt.sign(claims, 'some-other-secret-that-is-long-enough')).expect(401);
    await me(jwt.sign(claims, null, { algorithm: 'none' })).expect(401);
    await me(jwt.sign(claims, config.JWT_SECRET, { expiresIn: -10 })).expect(401);
  });
});
