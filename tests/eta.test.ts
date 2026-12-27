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
const eta = (input: Omit<EtaInput, 'id' | 'others' | 'promisedIn'>, others: CarriedOrder[] = [], promisedIn = 0) =>
  estimateEta({ id: 'mine', others, promisedIn, ...input });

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
  expect(reason('PICKED_UP', rider(0, false))).toMatchObject({ seconds: null, reason: 'RIDER_OFFLINE' });
  expect(reason('DELIVERED', rider(0))).toMatchObject({ seconds: null, reason: 'ORDER_FINISHED' });
});

it('uses the promised time until there is a rider, but never less than what is left to do', () => {
  const plan = (status: 'PLACED' | 'ACCEPTED' | 'READY', promisedIn: number) =>
    eta({ status, pickup, delivery, rider: null }, [], promisedIn);
  expect(plan('ACCEPTED', 1800)).toEqual({ seconds: 1800, deliveriesBefore: null, basis: 'plan', reason: null });
  // 9 minutes to find a rider and collect, plus a 3 km ride.
  const least = Math.round(540 + 3 * secondsPerKm);
  for (const late of [100, -900]) expect(Math.abs(plan('READY', late).seconds! - least)).toBeLessThan(5);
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
