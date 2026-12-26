import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { startDispatchWorker } from '../src/dispatch/worker.js';
import { answer, expectConsistent, offersOf, scene } from './dispatch-helpers.js';
import { closeAll, row, setStatus } from './helpers.js';

let stop: () => Promise<void>;
beforeAll(async () => {
  stop = await startDispatchWorker();
});
afterAll(async () => {
  await stop();
  await closeAll();
});

const waitForOffer = (rider: { id: string; token: string }, orderId: string, timeout = 3000) =>
  vi.waitFor(
    async () => {
      const offer = (await offersOf(rider)).find((o) => o.order_id === orderId);
      if (!offer) throw new Error('no offer yet');
      return offer.offer_id;
    },
    { timeout, interval: 50 },
  );

it('offers a ready order within a second', async () => {
  const { riders, readyOrder } = await scene([100]);
  const id = await readyOrder();
  await waitForOffer(riders[0]!, id, 1000);
});

it('moves to the next rider when an offer runs out, and on rejection', async () => {
  config.OFFER_TTL_SECONDS = 1;
  try {
    const { riders, readyOrder } = await scene([100, 200, 300]);
    const id = await readyOrder();
    const first = await waitForOffer(riders[0]!, id);
    const second = await waitForOffer(riders[1]!, id);
    await answer(riders[0]!, first).expect(409);
    config.OFFER_TTL_SECONDS = 30;
    await answer(riders[1]!, second, 'reject').expect(200);
    const third = await waitForOffer(riders[2]!, id);
    await answer(riders[2]!, third).expect(200);
    expect((await row('SELECT rider_id FROM orders WHERE id = ?', [id])).rider_id).toBe(riders[2]!.id);
  } finally {
    config.OFFER_TTL_SECONDS = 30;
  }
});

it('delivers 40 orders with 8 riders, never double-assigned or over capacity', async () => {
  const { riders, readyOrder } = await scene([100, 200, 300, 400, 500, 600, 700, 800]);
  const accepted = new Map<string, string>();
  let delivered = 0;
  let done = false;

  const ride = async (rider: (typeof riders)[0]) => {
    while (!done) {
      for (const offer of await offersOf(rider)) {
        // Every fourth decision is a rejection, so orders also move between riders.
        if (Math.random() < 0.25) {
          await answer(rider, offer.offer_id, 'reject');
          continue;
        }
        if ((await answer(rider, offer.offer_id)).status !== 200) continue;
        expect(accepted.has(offer.order_id)).toBe(false);
        accepted.set(offer.order_id, rider.id);
        await setStatus(offer.order_id, rider.token, 'PICKED_UP').expect(200);
        await setStatus(offer.order_id, rider.token, 'DELIVERED').expect(200);
        delivered++;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const working = Promise.all(riders.map(ride));
  await Promise.all(Array.from({ length: 40 }, readyOrder));
  try {
    await vi.waitFor(() => expect(delivered).toBe(40), { timeout: 20_000, interval: 50 });
  } finally {
    done = true;
    await working;
  }
  await expectConsistent();
}, 30_000);
