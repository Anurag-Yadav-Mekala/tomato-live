import { expect, it } from 'vitest';
import { estimateEta } from '../src/tracking/eta.js';

const pickup = { lat: 12.97, lng: 77.59 };
const north = (metres: number) => ({ lat: pickup.lat + metres / 111_195, lng: pickup.lng });
const delivery = north(3000);
const rider = (metres: number, online = true) => ({ location: north(metres), online });
// 1 km x 1.3 at 25 km/h
const secondsPerKm = 187.2;

it('counts both legs before pickup and one after', () => {
  const before = estimateEta({ status: 'READY', pickup, delivery, rider: rider(-1000) });
  expect(before.seconds).toBeCloseTo(4 * secondsPerKm, -1);
  const after = estimateEta({ status: 'PICKED_UP', pickup, delivery, rider: rider(1000) });
  expect(after.seconds).toBeCloseTo(2 * secondsPerKm, -1);
  expect(estimateEta({ status: 'PICKED_UP', pickup, delivery, rider: rider(3000) }).seconds).toBe(0);
});

it('gives a reason instead of a guess', () => {
  const reason = (status: 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED', r: ReturnType<typeof rider> | null) =>
    estimateEta({ status, pickup, delivery, rider: r });
  expect(reason('PLACED', null)).toEqual({ seconds: null, reason: 'FOOD_NOT_READY' });
  expect(reason('READY', null)).toEqual({ seconds: null, reason: 'FINDING_RIDER' });
  expect(reason('PICKED_UP', rider(0, false))).toEqual({ seconds: null, reason: 'RIDER_OFFLINE' });
  expect(reason('DELIVERED', rider(0))).toEqual({ seconds: null, reason: 'ORDER_FINISHED' });
});
