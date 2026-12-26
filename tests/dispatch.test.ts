import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pool } from '../src/db.js';
import { dispatchNearRider, dispatchOrder, recoverDispatch } from '../src/dispatch/dispatcher.js';
import { expireOffer } from '../src/dispatch/offers.js';
import { dispatchQueue } from '../src/dispatch/queue.js';
import { redis } from '../src/redis.js';
import { answer, expectConsistent, offersOf, scene } from './dispatch-helpers.js';
import { adminToken, closeAll, get, post, row, setStatus } from './helpers.js';

// No worker runs here. Tests call the worker's functions directly to control every race.
beforeEach(() => dispatchQueue.obliterate({ force: true }));
afterEach(expectConsistent);
afterAll(closeAll);

const orderRow = (id: string) => row('SELECT * FROM orders WHERE id = ?', [id]);
const riderLoad = (id: string) => row('SELECT active_orders, reserved_slots FROM riders WHERE id = ?', [id]);
const times = <T>(n: number, make: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => make(i)));
/** Moves an offer's deadline to this many seconds from now. */
const setDeadline = (offerId: string, seconds: number) =>
  pool.query('UPDATE rider_offers SET expires_at = NOW(3) + INTERVAL ? SECOND WHERE id = ?', [seconds, offerId]);
const passCooldown = (orderId: string) =>
  pool.query('UPDATE rider_offers SET responded_at = responded_at - INTERVAL 31 SECOND WHERE order_id = ?', [orderId]);
const jobs = () => dispatchQueue.getJobs(['waiting', 'delayed', 'active', 'prioritized']);

describe('choosing a rider', () => {
  it('only queues a job in the request, then offers to the nearest rider', async () => {
    const { riders, readyOrder } = await scene([900, 300, 1500]);
    const id = await readyOrder();
    expect((await orderRow(id)).dispatch_status).toBe('SEARCHING');
    expect((await jobs()).map((j) => j.name)).toEqual(['dispatch']);
    await dispatchOrder(id);
    const offers = await offersOf(riders[1]!);
    expect(offers).toEqual([{ offer_id: expect.any(String), order_id: id }]);
    expect(await offersOf(riders[0]!)).toEqual([]);
    const { ttl } = await row('SELECT TIMESTAMPDIFF(SECOND, created_at, expires_at) AS ttl FROM rider_offers WHERE order_id = ?', [id]);
    expect(ttl).toBe(30);
  });

  it('skips offline and full riders', async () => {
    const { riders, readyOrder } = await scene([100, 200, 300]);
    await redis.zadd('riders:seen', Date.now() - 61_000, riders[0]!.id);
    const [first, second, third] = [await readyOrder(), await readyOrder(), await readyOrder()];
    for (const id of [first, second, third]) await dispatchOrder(id);
    expect((await offersOf(riders[0]!)).length).toBe(0);
    expect((await offersOf(riders[1]!)).map((o) => o.order_id)).toEqual([first, second]);
    expect((await offersOf(riders[2]!)).map((o) => o.order_id)).toEqual([third]);
  });

  it('widens the radius up to 10 km and no further', async () => {
    const wide = await scene([9500]);
    const id = await wide.readyOrder();
    await dispatchOrder(id);
    expect(await offersOf(wide.riders[0]!)).toHaveLength(1);

    const beyond = await scene([10_500]);
    const lonely = await beyond.readyOrder();
    await dispatchOrder(lonely);
    const waiting = await orderRow(lonely);
    expect(waiting).toMatchObject({ dispatch_status: 'SEARCHING', failed_searches: 1 });
    expect(waiting.next_dispatch_at.getTime()).toBeGreaterThan(Date.now() + 1000);
  });

  it('lets a rider read an order only while it is offered to them', async () => {
    const { riders, readyOrder } = await scene([100, 200]);
    const id = await readyOrder();
    await dispatchOrder(id);
    await get(`/api/orders/${id}`, riders[0]!.token).expect(200);
    await get(`/api/orders/${id}`, riders[1]!.token).expect(403);
  });
});

describe('races', () => {
  it('creates one offer when 20 workers dispatch the same order', async () => {
    const { riders, readyOrder } = await scene([100, 200, 300, 400, 500]);
    const id = await readyOrder();
    await times(20, () => dispatchOrder(id));
    expect((await row('SELECT COUNT(*) AS n FROM rider_offers WHERE order_id = ?', [id])).n).toBe(1);
    expect(await offersOf(riders[0]!)).toHaveLength(1);
  });

  it('never exceeds capacity when 12 orders target the same rider', async () => {
    const { riders, readyOrder } = await scene([100]);
    const ids = await times(12, readyOrder);
    await Promise.all(ids.map((id) => dispatchOrder(id)));
    expect(await riderLoad(riders[0]!.id)).toEqual({ active_orders: 0, reserved_slots: 2 });
    const offers = await offersOf(riders[0]!);
    await Promise.all(offers.map((o) => answer(riders[0]!, o.offer_id).expect(200)));
    await Promise.all(ids.map((id) => dispatchOrder(id)));
    expect(await riderLoad(riders[0]!.id)).toEqual({ active_orders: 2, reserved_slots: 0 });
  });

  it('spreads parallel orders over parallel riders without double assignment', async () => {
    const { riders, readyOrder } = await scene([100, 150, 200, 250, 300, 350]);
    const ids = await times(12, readyOrder);
    await Promise.all([...ids, ...ids].map((id) => dispatchOrder(id)));
    for (const rider of riders) expect(await offersOf(rider)).toHaveLength(2);
  });

  it('counts a repeated accept once', async () => {
    const { riders, readyOrder } = await scene([100]);
    const id = await readyOrder();
    await dispatchOrder(id);
    const [offer] = await offersOf(riders[0]!);
    const results = await times(8, () => answer(riders[0]!, offer!.offer_id));
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(200));
    expect(await riderLoad(riders[0]!.id)).toEqual({ active_orders: 1, reserved_slots: 0 });
    expect(await orderRow(id)).toMatchObject({ rider_id: riders[0]!.id, dispatch_status: 'ASSIGNED', status: 'READY' });
  });

  it('lets exactly one of accept, reject, cancel and expiry win', async () => {
    const { riders, restaurant, readyOrder } = await scene([100], 20);
    const rider = riders[0]!;
    for (let i = 0; i < 12; i++) {
      const id = await readyOrder();
      await dispatchOrder(id);
      const offer = (await offersOf(rider)).find((o) => o.order_id === id)!;
      // Accept and expiry disagree about the deadline only if one of them ignores the clock.
      if (i % 2) await setDeadline(offer.offer_id, 0.01);
      const rival = i % 3;
      const [accept, other] = await Promise.all([
        answer(rider, offer.offer_id),
        rival === 0
          ? setStatus(id, restaurant.token, 'CANCELLED').then((r) => r.status === 200)
          : rival === 1
            ? answer(rider, offer.offer_id, 'reject').then((r) => r.status === 200)
            : new Promise((resolve) => setTimeout(resolve, 12)).then(() => expireOffer(offer.offer_id)),
      ]);
      const after = await orderRow(id);
      if (accept.status === 200) expect(after.rider_id).toBe(rider.id);
      else expect(after.rider_id).toBeNull();
      // Cancelling is allowed after an accept, so only there may both succeed.
      if (rival !== 0) expect(accept.status === 200 && other).toBe(false);
      await expectConsistent();
    }
  });
});

describe('answers', () => {
  it('rejects a late accept even when the expiry job has not run', async () => {
    const { riders, readyOrder } = await scene([100, 200]);
    const id = await readyOrder();
    await dispatchOrder(id);
    const [offer] = await offersOf(riders[0]!);
    await setDeadline(offer!.offer_id, 0);
    expect(await offersOf(riders[0]!)).toEqual([]);
    const late = await answer(riders[0]!, offer!.offer_id).expect(409);
    expect(late.body.error.code).toBe('OFFER_EXPIRED');

    expect(await expireOffer(offer!.offer_id)).toBe(true);
    expect(await expireOffer(offer!.offer_id)).toBe(false);
    await dispatchOrder(id);
    const [next] = await offersOf(riders[1]!);
    await answer(riders[1]!, next!.offer_id).expect(200);
    await answer(riders[0]!, offer!.offer_id).expect(409);
    expect((await orderRow(id)).rider_id).toBe(riders[1]!.id);
  });

  it('does not expire an offer early', async () => {
    const { riders, readyOrder } = await scene([100]);
    await dispatchOrder(await readyOrder());
    const [offer] = await offersOf(riders[0]!);
    expect(await expireOffer(offer!.offer_id)).toBe(false);
  });

  it('moves on after a rejection, and returns only when nobody else is left', async () => {
    const { riders, readyOrder } = await scene([100, 4000]);
    const [near, far] = riders as [(typeof riders)[0], (typeof riders)[0]];
    const id = await readyOrder();
    await dispatchOrder(id);
    const [first] = await offersOf(near!);
    await answer(near!, first!.offer_id, 'reject').expect(200);
    await answer(near!, first!.offer_id, 'reject').expect(200);
    await answer(near!, first!.offer_id).expect(409);
    await dispatchOrder(id);
    const [second] = await offersOf(far!);
    await answer(far!, second!.offer_id, 'reject').expect(200);

    await dispatchOrder(id);
    expect([...(await offersOf(near!)), ...(await offersOf(far!))]).toEqual([]);
    await passCooldown(id);
    await dispatchOrder(id);
    expect(await offersOf(near!)).toHaveLength(1);
  });

  it('refuses other riders, other roles and unknown offers', async () => {
    const { riders, customer, readyOrder } = await scene([100, 200]);
    const id = await readyOrder();
    await dispatchOrder(id);
    const [offer] = await offersOf(riders[0]!);
    await answer(riders[1]!, offer!.offer_id).expect(403);
    await answer(riders[1]!, offer!.offer_id, 'reject').expect(403);
    await post(`/api/riders/${riders[0]!.id}/offers/${offer!.offer_id}/accept`, riders[1]!.token).expect(403);
    await post(`/api/riders/${riders[0]!.id}/offers/${offer!.offer_id}/accept`, customer.token).expect(403);
    await answer(riders[0]!, randomUUID()).expect(404);
    await get(`/api/riders/${riders[0]!.id}/offers`, riders[1]!.token).expect(403);
  });
});

describe('queue and recovery', () => {
  it('keeps one waiting job however often an order is queued', async () => {
    const { readyOrder } = await scene([100]);
    const id = await readyOrder();
    for (let i = 0; i < 5; i++) await recoverDispatch();
    const mine = (await jobs()).filter((j) => j.data.orderId === id);
    expect(mine).toHaveLength(1);
  });

  it('finds orders whose job was lost, and offers whose expiry was lost', async () => {
    const { riders, readyOrder } = await scene([100, 200]);
    const id = await readyOrder();
    await dispatchQueue.obliterate({ force: true });
    await recoverDispatch();
    expect((await jobs()).some((j) => j.data.orderId === id)).toBe(true);

    await dispatchOrder(id);
    const [offer] = await offersOf(riders[0]!);
    await setDeadline(offer!.offer_id, -2);
    await dispatchQueue.obliterate({ force: true });
    await recoverDispatch();
    expect((await row('SELECT status FROM rider_offers WHERE id = ?', [offer!.offer_id])).status).toBe('EXPIRED');
    expect((await jobs()).some((j) => j.name === 'dispatch' && j.data.orderId === id)).toBe(true);
  });

  it('keeps recovering other orders when one offer cannot be expired', async () => {
    const { riders, readyOrder } = await scene([100]);
    const broken = await readyOrder();
    await dispatchOrder(broken);
    const [offer] = await offersOf(riders[0]!);
    await setDeadline(offer!.offer_id, -5);
    await pool.query('UPDATE riders SET reserved_slots = 0 WHERE id = ?', [riders[0]!.id]);
    const healthy = await readyOrder();
    await dispatchQueue.obliterate({ force: true });
    await recoverDispatch();
    expect((await jobs()).some((j) => j.data.orderId === healthy)).toBe(true);
    await pool.query('UPDATE riders SET reserved_slots = 1 WHERE id = ?', [riders[0]!.id]);
  });

  it('waits before trying an order that found nobody', async () => {
    const { readyOrder } = await scene([]);
    const id = await readyOrder();
    await dispatchOrder(id);
    await dispatchQueue.obliterate({ force: true });
    await recoverDispatch();
    expect((await jobs()).some((j) => j.data.orderId === id)).toBe(false);
    await pool.query('UPDATE orders SET failed_searches = 60 WHERE id = ?', [id]);
    await dispatchOrder(id);
    expect((await orderRow(id)).next_dispatch_at.getTime()).toBeGreaterThan(Date.now() + 25_000);
  });

  it('tries the oldest waiting orders nearby as soon as a slot is free', async () => {
    const { riders, readyOrder } = await scene([100], 1);
    const elsewhere = await scene([]);
    const far = await elsewhere.readyOrder();
    const [first, second, third] = [await readyOrder(), await readyOrder(), await readyOrder()];
    for (const id of [first, second, third, far]) await dispatchOrder(id);
    const [offer] = await offersOf(riders[0]!);
    await answer(riders[0]!, offer!.offer_id).expect(200);
    await setStatus(first, riders[0]!.token, 'PICKED_UP').expect(200);
    await dispatchQueue.obliterate({ force: true });
    await setStatus(first, riders[0]!.token, 'DELIVERED').expect(200);
    expect((await jobs()).map((j) => j.name)).toEqual(['rider-free']);
    await dispatchQueue.obliterate({ force: true });
    await dispatchNearRider(riders[0]!.id);
    const queued = (await jobs()).sort((a, b) => Number(a.id) - Number(b.id)).map((j) => j.data.orderId);
    expect(queued).toEqual([second, third]);
  });

  it('still answers the request when the queue is unreachable', async () => {
    const { readyOrder } = await scene([100]);
    const broken = vi.spyOn(dispatchQueue, 'addBulk').mockRejectedValueOnce(new Error('redis is down'));
    const id = await readyOrder();
    broken.mockRestore();
    expect((await orderRow(id)).status).toBe('READY');
    await recoverDispatch();
    expect((await jobs()).some((j) => j.data.orderId === id)).toBe(true);
  });

  it('frees the slot when an offered or assigned order is cancelled', async () => {
    const { riders, readyOrder } = await scene([100]);
    const [offered, assigned] = [await readyOrder(), await readyOrder()];
    await dispatchOrder(offered);
    await dispatchOrder(assigned);
    const offers = await offersOf(riders[0]!);
    await answer(riders[0]!, offers.find((o) => o.order_id === assigned)!.offer_id).expect(200);
    await setStatus(offered, adminToken, 'CANCELLED').expect(200);
    await setStatus(assigned, adminToken, 'CANCELLED').expect(200);
    expect(await riderLoad(riders[0]!.id)).toEqual({ active_orders: 0, reserved_slots: 0 });
    await answer(riders[0]!, offers.find((o) => o.order_id === offered)!.offer_id).expect(409);
  });
});
