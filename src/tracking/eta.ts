import type { OrderStatus } from '../orders/transitions.js';
import type { RiderPosition } from '../riders/locations.js';
import type { Location } from '../validation.js';
import { planRoute } from './route.js';
import type { CarriedOrder } from './route.js';

export type EtaInput = {
  id: string;
  status: OrderStatus;
  pickup: Location;
  delivery: Location;
  /** Null when no rider is assigned. */
  rider: Pick<RiderPosition, 'location' | 'online'> | null;
  /** Other orders the same rider is carrying. */
  others: CarriedOrder[];
};

export const etaReasons = ['ORDER_FINISHED', 'FOOD_NOT_READY', 'FINDING_RIDER', 'RIDER_OFFLINE'] as const;
export type Eta =
  | { seconds: number; deliveriesBefore: number; reason: null }
  | { seconds: null; deliveriesBefore: null; reason: (typeof etaReasons)[number] };

const unavailable = (reason: (typeof etaReasons)[number]): Eta => ({ seconds: null, deliveriesBefore: null, reason });

/** Estimated seconds until delivery along the rider's whole route, or why there is no estimate. */
export function estimateEta({ id, status, pickup, delivery, rider, others }: EtaInput): Eta {
  if (status === 'DELIVERED' || status === 'CANCELLED') return unavailable('ORDER_FINISHED');
  if (status === 'PLACED' || status === 'ACCEPTED') return unavailable('FOOD_NOT_READY');
  if (!rider) return unavailable('FINDING_RIDER');
  // An old position would give a confident but wrong answer.
  if (!rider.online) return unavailable('RIDER_OFFLINE');
  const route = planRoute(rider.location, [{ id, pickup, delivery, picked_up: status === 'PICKED_UP' }, ...others]);
  const index = route.findIndex((stop) => stop.type === 'delivery' && stop.order_id === id);
  return {
    seconds: route[index]!.seconds,
    deliveriesBefore: route.slice(0, index).filter((stop) => stop.type === 'delivery').length,
    reason: null,
  };
}
