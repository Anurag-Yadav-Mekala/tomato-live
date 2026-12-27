import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { distanceMetres } from '../src/geo.js';
import { pool } from '../src/db.js';
import { runEvery } from '../src/recurring.js';
import { redis } from '../src/redis.js';
import { findNearbyRiders, getPositions, purgeOldPositions, recordLocations } from '../src/riders/locations.js';
import type { Actor } from './helpers.js';
import { adminToken, app, closeAll, createActors, get, post } from './helpers.js';

afterAll(closeAll);

/** Test files share Redis, so each test works in its own part of the world. */
const somewhere = () => ({ lat: Math.random() * 120 - 60, lng: Math.random() * 340 - 170 });
const north = (from: { lat: number; lng: number }, metres: number) => ({
  lat: from.lat + metres / 111_195,
  lng: from.lng,
});
const seenSecondsAgo = (id: string, seconds: number) => redis.zadd('riders:seen', Date.now() - seconds * 1000, id);

describe('location pings', () => {
  let rider: Actor;
  let other: Actor;
  let customer: Actor;
  beforeAll(async () => {
    const actors = await createActors({ riders: 2, customers: 1, near: somewhere() });
    [rider, other] = actors.riders as [Actor, Actor];
    customer = actors.customers[0]!;
  });

  it('stores the latest position without touching MySQL', async () => {
    const spy = vi.spyOn(pool, 'query');
    for (const lat of [12.9, 12.91, 12.92]) {
      await post(`/api/riders/${rider.id}/location`, rider.token, { lat, lng: 77.6 }).expect(200);
    }
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    const res = await get(`/api/riders/${rider.id}`, rider.token).expect(200);
    expect(res.body).toMatchObject({ capacity: 2, active_orders: 0, reserved_slots: 0, online: true });
    expect(res.body.location.lat).toBeCloseTo(12.92, 4);
    expect(res.body.location.lng).toBeCloseTo(77.6, 4);
  });

  it('refuses other users and bad coordinates', async () => {
    const path = `/api/riders/${rider.id}/location`;
    const body = { lat: 1, lng: 1 };
    await request(app).post(path).send(body).expect(401);
    await post(path, other.token, body).expect(403);
    await post(path, customer.token, body).expect(403);
    for (const bad of [{}, { lat: 91, lng: 0 }, { lat: 89, lng: 0 }, { lat: 0, lng: 181 }, { lat: '1', lng: 1 }]) {
      await post(path, rider.token, bad).expect(400);
    }
  });

  it('lists online riders for admins even when many newer ones exist', async () => {
    const { riders } = await createActors({ riders: 1 });
    const old = riders[0]!;
    await createActors({ riders: 210 });
    await post(`/api/riders/${old.id}/location`, old.token, { lat: 1, lng: 1 }).expect(200);
    const { body } = await get('/api/riders', adminToken).expect(200);
    expect(body.riders).toHaveLength(200);
    expect(body.riders.map((r: { id: string }) => r.id)).toContain(old.id);
  });

  it('limits rider details to the rider and admins', async () => {
    await get(`/api/riders/${rider.id}`, other.token).expect(403);
    await get(`/api/riders/${rider.id}`, adminToken).expect(200);
    await get(`/api/riders/${randomUUID()}`, adminToken).expect(404);
    await get('/api/riders', rider.token).expect(403);
    const list = await get('/api/riders', adminToken).expect(200);
    const live = await get('/api/riders?source=live', adminToken).expect(200);
    expect(live.body.riders.every((r: { is_test: boolean }) => !r.is_test)).toBe(true);
    expect(list.body.riders.length).toBeGreaterThan(0);
  });
});

describe('nearest riders', () => {
  it('returns online riders in the radius, nearest first', async () => {
    const centre = somewhere();
    const [near, middle, far, outside] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await recordLocations([
      { riderId: far, location: north(centre, 2500) },
      { riderId: near, location: north(centre, 200) },
      { riderId: outside, location: north(centre, 3500) },
      { riderId: middle, location: north(centre, 900) },
    ]);
    const found = await findNearbyRiders(centre, 3000);
    expect(found.map((r) => r.riderId)).toEqual([near, middle, far]);
    expect(found[0]!.distanceM).toBeGreaterThan(195);
    expect(found[0]!.distanceM).toBeLessThan(205);
    expect(distanceMetres(centre, north(centre, 900))).toBeCloseTo(900, 0);
  });

  it('drops a rider after 60 silent seconds and takes them back on the next ping', async () => {
    const centre = somewhere();
    const riderId = randomUUID();
    const ids = async () => (await findNearbyRiders(centre, 1000)).map((r) => r.riderId);
    await recordLocations([{ riderId, location: centre }]);
    await seenSecondsAgo(riderId, 58);
    expect(await ids()).toEqual([riderId]);
    await seenSecondsAgo(riderId, 60);
    expect(await ids()).toEqual([]);
    expect((await getPositions([riderId])).get(riderId)?.online).toBe(false);
    await recordLocations([{ riderId, location: centre }]);
    expect(await ids()).toEqual([riderId]);
  });

  it('starts eval riders online near the requested point', async () => {
    const near = somewhere();
    const { riders } = await createActors({ riders: 100, near });
    const found = await findNearbyRiders(near, 1505);
    expect(new Set(found.map((r) => r.riderId))).toEqual(new Set(riders.map((r) => r.id)));
  });
});

describe('cleanup', () => {
  it('removes only positions older than 10 minutes', async () => {
    const [old, offline] = [randomUUID(), randomUUID()];
    await recordLocations([old, offline].map((riderId) => ({ riderId, location: somewhere() })));
    await seenSecondsAgo(old, 601);
    await seenSecondsAgo(offline, 300);
    expect(await purgeOldPositions()).toBeGreaterThanOrEqual(1);
    const left = await getPositions([old, offline]);
    expect([...left.keys()]).toEqual([offline]);
    expect(await redis.zscore('riders:geo', old)).toBeNull();
  });

  it('repeats without overlapping, survives failures and stops cleanly', async () => {
    let running = 0;
    let runs = 0;
    const stop = runEvery(5, 'test', async () => {
      expect(++running).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 15));
      running--;
      if (++runs === 1) throw new Error('first run fails');
    });
    await vi.waitFor(() => expect(runs).toBeGreaterThanOrEqual(3));
    await stop();
    const after = runs;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(runs).toBe(after);
    expect(running).toBe(0);
  });
});
