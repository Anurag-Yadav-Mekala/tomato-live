import { expect, it } from 'vitest';
import { estimateEta } from '../src/tracking/eta.js';
import type { EtaInput } from '../src/tracking/eta.js';
import { planRoute } from '../src/tracking/route.js';
import type { CarriedOrder } from '../src/tracking/route.js';

const pickup = { lat: 12.97, lng: 77.59 };
const north = (metres: number) => ({ lat: pickup.lat + metres / 111_195, lng: pickup.lng });
const delivery = north(3000);
const rider = (metres: number, online = true) => ({ location: north(metres), online });
// 1 km x 1.3 at 25 km/h
const secondsPerKm = 187.2;
const eta = (input: Omit<EtaInput, 'id' | 'others'>, others: CarriedOrder[] = []) => estimateEta({ id: 'mine', others, ...input });

it('counts both legs before pickup and one after', () => {
  const before = eta({ status: 'READY', pickup, delivery, rider: rider(-1000) });
  expect(before.seconds).toBeCloseTo(4 * secondsPerKm, -1);
  const after = eta({ status: 'PICKED_UP', pickup, delivery, rider: rider(1000) });
  expect(after.seconds).toBeCloseTo(2 * secondsPerKm, -1);
  expect(eta({ status: 'PICKED_UP', pickup, delivery, rider: rider(3000) }).seconds).toBe(0);
});

it('gives a reason instead of a guess', () => {
  const reason = (status: 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED', r: ReturnType<typeof rider> | null) =>
    eta({ status, pickup, delivery, rider: r });
  expect(reason('PLACED', null)).toMatchObject({ seconds: null, reason: 'FOOD_NOT_READY' });
  expect(reason('READY', null)).toMatchObject({ seconds: null, reason: 'FINDING_RIDER' });
  expect(reason('PICKED_UP', rider(0, false))).toMatchObject({ seconds: null, reason: 'RIDER_OFFLINE' });
  expect(reason('DELIVERED', rider(0))).toMatchObject({ seconds: null, reason: 'ORDER_FINISHED' });
});

it('collects both orders, then delivers the nearer one first', () => {
  const near = { id: 'near', pickup, delivery: north(1000), picked_up: false };
  const far = { id: 'far', pickup, delivery: north(3000), picked_up: false };
  const route = planRoute(north(-1000), [far, near]);
  expect(route.map((s) => `${s.type} ${s.order_id}`)).toEqual(['pickup far', 'pickup near', 'delivery near', 'delivery far']);
  expect(route.at(-1)!.seconds).toBeCloseTo(4 * secondsPerKm, -1);
});

it('counts the detour for another delivery in the ETA', () => {
  const other = { id: 'other', pickup, delivery: north(-500), picked_up: true };
  const input = { status: 'PICKED_UP', pickup, delivery, rider: rider(0) } as const;
  expect(eta(input).seconds).toBeCloseTo(3 * secondsPerKm, -1);
  expect(eta(input, [other])).toMatchObject({ deliveriesBefore: 1 });
  expect(eta(input, [other]).seconds).toBeCloseTo(4 * secondsPerKm, -1);
});
