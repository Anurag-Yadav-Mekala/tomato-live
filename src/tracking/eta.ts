import type { OrderStatus } from '../orders/transitions.js';
import type { RiderPosition } from '../riders/locations.js';
import { travelSeconds } from '../geo.js';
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
  /** Seconds until the promised time. Negative when it has passed. */
  promisedIn: number;
};

export const etaReasons = ['ORDER_FINISHED', 'RIDER_OFFLINE'] as const;
/** 'route': from the rider's live position. 'plan': from the promised time, before there is a rider. */
export const etaBases = ['route', 'plan'] as const;
export type Eta =
  | { seconds: number; deliveriesBefore: number | null; basis: (typeof etaBases)[number]; reason: null }
  | { seconds: null; deliveriesBefore: null; basis: null; reason: (typeof etaReasons)[number] };

/** Time allowed for finding a rider (2 min) and pickup (7). See support/delay.ts. */
const PICKUP_SECONDS = 9 * 60;

const unavailable = (reason: (typeof etaReasons)[number]): Eta => ({ seconds: null, deliveriesBefore: null, basis: null, reason });

/**
 * Estimated seconds until delivery, or why there is no estimate. With a rider it follows their
 * whole route. Before that it is the promised time, moved back once what is left cannot fit in it.
 */
export function estimateEta({ id, status, pickup, delivery, rider, others, promisedIn }: EtaInput): Eta {
  if (status === 'DELIVERED' || status === 'CANCELLED') return unavailable('ORDER_FINISHED');
  if (!rider) {
    const least = PICKUP_SECONDS + travelSeconds(pickup, delivery);
    return { seconds: Math.round(Math.max(promisedIn, least)), deliveriesBefore: null, basis: 'plan', reason: null };
  }
  // An old position would give a confident but wrong answer.
  if (!rider.online) return unavailable('RIDER_OFFLINE');
  const route = planRoute(rider.location, [{ id, pickup, delivery, picked_up: status === 'PICKED_UP' }, ...others]);
  const index = route.findIndex((stop) => stop.type === 'delivery' && stop.order_id === id);
  return {
    seconds: route[index]!.seconds,
    deliveriesBefore: route.slice(0, index).filter((stop) => stop.type === 'delivery').length,
    basis: 'route',
    reason: null,
  };
}
