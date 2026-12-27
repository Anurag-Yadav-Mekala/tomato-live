import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db.js';
import { AppError } from '../errors.js';
import { registry } from '../openapi.js';
import { orderStatuses } from '../orders/transitions.js';
import type { OrderStatus } from '../orders/transitions.js';
import { getPositions } from '../riders/locations.js';
import { locationSchema } from '../validation.js';
import type { Location } from '../validation.js';
import { estimateEta, etaBases, etaReasons } from './eta.js';
import { loadCarriedOrders } from './route.js';
import type { CarriedOrder } from './route.js';

export const trackingSchema = registry.register(
  'Tracking',
  z.object({
    order_id: z.uuid(),
    status: z.enum(orderStatuses),
    dispatch_status: z.enum(['NONE', 'SEARCHING', 'OFFERED', 'ASSIGNED']),
    version: z.number().int().meta({ description: 'Never goes down within a stream' }),
    rider_id: z.uuid().nullable(),
    rider_online: z.boolean().nullable(),
    rider_location: locationSchema.nullable().meta({ description: 'Last known position' }),
    rider_last_seen: z.iso.datetime().nullable(),
    eta_seconds: z.number().int().nullable().meta({ description: 'An estimate from distance and average speed' }),
    eta_basis: z.enum(etaBases).nullable().meta({ description: "'route' from the rider's position, 'plan' from the promised time while there is no rider" }),
    eta_at: z.iso.datetime().nullable(),
    eta_unavailable_reason: z.enum(etaReasons).nullable(),
    deliveries_before_yours: z.number().int().nullable().meta({ description: 'Stops the rider makes first' }),
    promised_at: z.iso.datetime(),
    updated_at: z.iso.datetime().meta({ description: 'When this message was made' }),
  }),
);
export type Tracking = z.infer<typeof trackingSchema>;

export type TrackedOrder = {
  id: string;
  customer_id: string;
  restaurant_id: string;
  rider_id: string | null;
  status: OrderStatus;
  dispatch_status: Tracking['dispatch_status'];
  version: number;
  promised_at: Date;
  pickup: Location;
  delivery: Location;
  /** Other orders the same rider is carrying. */
  others: CarriedOrder[];
};

export async function loadTrackedOrder(id: string): Promise<TrackedOrder> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT o.id, o.customer_id, o.restaurant_id, o.rider_id, o.status, o.dispatch_status, o.version, o.promised_at,
            o.delivery_lat, o.delivery_lng, r.lat, r.lng
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = ?`,
    [id],
  );
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Order not found');
  const { lat, lng, delivery_lat, delivery_lng, ...order } = rows[0];
  const active = order.status === 'READY' || order.status === 'PICKED_UP';
  const carried = order.rider_id && active ? await loadCarriedOrders(order.rider_id) : [];
  return {
    ...(order as Omit<TrackedOrder, 'pickup' | 'delivery' | 'others'>),
    others: carried.filter((o) => o.id !== id),
    pickup: { lat, lng },
    delivery: { lat: delivery_lat, lng: delivery_lng },
  };
}

/** Combines the order with the rider's current position. The position comes from Redis only. */
export async function buildTracking(order: TrackedOrder): Promise<Tracking> {
  // Once an order is finished, the rider's whereabouts are no longer the customer's business.
  const finished = order.status === 'DELIVERED' || order.status === 'CANCELLED';
  const riderId = order.rider_id;
  const position = riderId && !finished ? (await getPositions([riderId])).get(riderId) : undefined;
  const now = Date.now();
  const eta = estimateEta({
    id: order.id,
    others: order.others,
    status: order.status,
    pickup: order.pickup,
    delivery: order.delivery,
    rider: riderId ? (position ?? { location: order.pickup, online: false }) : null,
    promisedIn: (order.promised_at.getTime() - now) / 1000,
  });
  return {
    order_id: order.id,
    status: order.status,
    dispatch_status: order.dispatch_status,
    version: order.version,
    rider_id: riderId,
    rider_online: riderId && !finished ? (position?.online ?? false) : null,
    rider_location: position?.location ?? null,
    rider_last_seen: position?.lastSeen.toISOString() ?? null,
    eta_seconds: eta.seconds,
    eta_basis: eta.basis,
    eta_at: eta.seconds === null ? null : new Date(now + eta.seconds * 1000).toISOString(),
    eta_unavailable_reason: eta.reason,
    deliveries_before_yours: eta.deliveriesBefore,
    promised_at: order.promised_at.toISOString(),
    updated_at: new Date(now).toISOString(),
  };
}
