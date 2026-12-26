import { travelSeconds } from '../geo.js';
import type { OrderStatus } from '../orders/transitions.js';
import type { RiderPosition } from '../riders/locations.js';
import type { Location } from '../validation.js';

export type EtaInput = {
  status: OrderStatus;
  pickup: Location;
  delivery: Location;
  /** Null when no rider is assigned. */
  rider: Pick<RiderPosition, 'location' | 'online'> | null;
};

export const etaReasons = ['ORDER_FINISHED', 'FOOD_NOT_READY', 'FINDING_RIDER', 'RIDER_OFFLINE'] as const;
export type Eta = { seconds: number; reason: null } | { seconds: null; reason: (typeof etaReasons)[number] };

const unavailable = (reason: (typeof etaReasons)[number]): Eta => ({ seconds: null, reason });

/** Estimated seconds until delivery, or why there is no estimate. */
export function estimateEta({ status, pickup, delivery, rider }: EtaInput): Eta {
  if (status === 'DELIVERED' || status === 'CANCELLED') return unavailable('ORDER_FINISHED');
  if (status === 'PLACED' || status === 'ACCEPTED') return unavailable('FOOD_NOT_READY');
  if (!rider) return unavailable('FINDING_RIDER');
  // An old position would give a confident but wrong answer.
  if (!rider.online) return unavailable('RIDER_OFFLINE');
  const seconds =
    status === 'PICKED_UP'
      ? travelSeconds(rider.location, delivery)
      : travelSeconds(rider.location, pickup) + travelSeconds(pickup, delivery);
  return { seconds: Math.round(seconds), reason: null };
}
