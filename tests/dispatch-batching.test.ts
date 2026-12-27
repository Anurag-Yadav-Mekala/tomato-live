import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { dispatchOrder } from '../src/dispatch/dispatcher.js';
import { dispatchQueue } from '../src/dispatch/queue.js';
import { buildTracking, loadTrackedOrder } from '../src/tracking/snapshot.js';
import { recordLocations } from '../src/riders/locations.js';
import { answer, expectConsistent, offersOf, scene } from './dispatch-helpers.js';
import { adminToken, closeAll, get, row, setStatus } from './helpers.js';

beforeEach(() => dispatchQueue.obliterate({ force: true }));
afterEach(expectConsistent);
afterAll(closeAll);

const batchOf = async (orderId: string) =>
  (await row("SELECT batch_id FROM rider_offers WHERE order_id = ? AND status IN ('PENDING', 'ACCEPTED')", [orderId])).batch_id;
/** Puts an order's destination this many metres north of its restaurant. */
const deliverTo = (orderId: string, metres: number) =>
  pool.query(
    `UPDATE orders o JOIN restaurants r ON r.id = o.restaurant_id
     SET o.delivery_lat = r.lat + ?, o.delivery_lng = r.lng WHERE o.id = ?`,
    [metres / 111_195, orderId],
  );
const acceptAll = async (rider: { id: string; token: string }) => {
  for (const offer of await offersOf(rider)) await answer(rider, offer.offer_id).expect(200);
};

describe('batching', () => {
  it('gives two orders on one route to the nearest rider, in one go', async () => {
    const { riders, readyOrder } = await scene([500, 900]);
    const [first, second] = [await readyOrder(), await readyOrder()];
    await deliverTo(first, 3000);
    await deliverTo(second, 2000);
    await dispatchOrder(first);
    expect((await offersOf(riders[0]!)).map((o) => o.order_id).sort()).toEqual([first, second].sort());
    expect(await batchOf(first)).not.toBeNull();
    expect(await batchOf(second)).toBe(await batchOf(first));

    // The route collects both and drops the nearer one first, and the ETAs follow it.
    await acceptAll(riders[0]!);
    const { stops } = (await get(`/api/riders/${riders[0]!.id}/route`, riders[0]!.token).expect(200)).body;
    expect(stops.map((s: { type: string }) => s.type)).toEqual(['pickup', 'pickup', 'delivery', 'delivery']);
    expect(stops[2].order_id).toBe(second);
    const tracking = await buildTracking(await loadTrackedOrder(first));
    expect(tracking.deliveries_before_yours).toBe(1);
    expect(tracking.eta_seconds).toBe(stops[3].seconds);
    const stats = await get('/api/admin/stats', adminToken).expect(200);
    expect(stats.body.offers.batched).toBeGreaterThanOrEqual(2);
  });

  it('ends the batch when one of the two offers is declined', async () => {
    const { riders, readyOrder } = await scene([500]);
    const [first, second] = [await readyOrder(), await readyOrder()];
    await deliverTo(first, 2000);
    await deliverTo(second, 2500);
    await dispatchOrder(first);
    expect(await batchOf(second)).not.toBeNull();
    const declined = (await offersOf(riders[0]!)).find((o) => o.order_id === first)!;
    await answer(riders[0]!, declined.offer_id, 'reject').expect(200);
    expect(await batchOf(second)).toBeNull();
  });

  it('does not pair distant addresses, or more than two orders', async () => {
    const { riders, readyOrder } = await scene([500], 4);
    const ids = [await readyOrder(), await readyOrder(), await readyOrder(), await readyOrder()];
    for (const [i, metres] of [1000, 1500, 1200, 6000].entries()) await deliverTo(ids[i]!, metres);
    for (const id of ids) await dispatchOrder(id);
    expect(await offersOf(riders[0]!)).toHaveLength(4);
    const batches = await Promise.all(ids.map(batchOf));
    expect(batches[0]).toBe(batches[1]);
    expect(batches[2]).toBeNull();
    expect(batches[3]).toBeNull();
  });

  it('still uses the nearest free rider when the batch partner has no room', async () => {
    const { riders, readyOrder } = await scene([500, 800], 1);
    const [first, second] = [await readyOrder(), await readyOrder()];
    await deliverTo(first, 2000);
    await deliverTo(second, 2000);
    await dispatchOrder(first);
    expect((await offersOf(riders[0]!)).map((o) => o.order_id)).toEqual([first]);
    expect((await offersOf(riders[1]!)).map((o) => o.order_id)).toEqual([second]);
    expect(await batchOf(second)).toBeNull();
  });

  it('prefers a nearer rider over one already carrying a matching order', async () => {
    const { riders, readyOrder } = await scene([500, 5000]);
    const first = await readyOrder();
    await dispatchOrder(first);
    await acceptAll(riders[0]!);
    // The second rider is now closer to the restaurant than the first.
    const at = await row('SELECT lat, lng FROM restaurants r JOIN orders o ON o.restaurant_id = r.id WHERE o.id = ?', [first]);
    await recordLocations([{ riderId: riders[1]!.id, location: { lat: at.lat, lng: at.lng } }]);
    const second = await readyOrder();
    await dispatchOrder(second);
    expect((await offersOf(riders[1]!)).map((o) => o.order_id)).toEqual([second]);
  });
});

describe('surge', () => {
  it('serves the longest-waiting order first when riders are scarce', async () => {
    const { riders, readyOrder } = await scene([500], 1);
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await readyOrder());
    await dispatchOrder(ids[3]!);
    expect((await offersOf(riders[0]!)).map((o) => o.order_id)).toEqual([ids[0]]);
  });

  it('reaches further only while there is a surge', async () => {
    const { riders, readyOrder } = await scene([12_000], 1);
    const first = await readyOrder();
    await dispatchOrder(first);
    expect(await offersOf(riders[0]!)).toEqual([]);
    await readyOrder();
    await readyOrder();
    await dispatchOrder(first);
    expect((await offersOf(riders[0]!)).map((o) => o.order_id)).toEqual([first]);
  });

  it('does not slow down older orders because of searches for newer ones', async () => {
    const { readyOrder } = await scene([], 1);
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await readyOrder());
    for (let i = 0; i < 3; i++) await dispatchOrder(ids[3]!);
    const failures = async (id: string) => (await row('SELECT failed_searches AS n FROM orders WHERE id = ?', [id])).n;
    expect(await failures(ids[3]!)).toBe(3);
    expect(await failures(ids[0]!)).toBe(0);
  });

  it('keeps orders in place when there are enough riders', async () => {
    const { riders, readyOrder } = await scene([500, 600, 700], 2);
    const ids = [await readyOrder(), await readyOrder(), await readyOrder()];
    for (const [i, metres] of [4000, -4000, 9000].entries()) await deliverTo(ids[i]!, metres);
    await dispatchOrder(ids[2]!);
    expect((await offersOf(riders[0]!)).map((o) => o.order_id)).toEqual([ids[2]]);
  });
});

it('shows dispatch activity to admins only', async () => {
  const { riders, customer, readyOrder } = await scene([500]);
  const id = await readyOrder();
  await dispatchOrder(id);
  const { offers } = (await get('/api/admin/offers', adminToken).expect(200)).body;
  expect(offers[0]).toMatchObject({ order_id: id, rider_id: riders[0]!.id, status: 'PENDING', batched: false });
  await get('/api/admin/offers', customer.token).expect(403);
  await get('/api/admin/stats', riders[0]!.token).expect(403);
  await setStatus(id, adminToken, 'CANCELLED').expect(200);
});
