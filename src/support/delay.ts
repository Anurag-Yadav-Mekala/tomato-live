import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../db.js';
import { travelSeconds } from '../geo.js';
import type { OrderStatus } from '../orders/transitions.js';

export const delayReasons = [
  'PAYMENT_PENDING',
  'RESTAURANT_DELAY',
  'NO_RIDER_AVAILABLE',
  'OFFERS_NOT_ACCEPTED',
  'PICKUP_DELAY',
  'RIDER_OFFLINE',
  'DELIVERY_DELAY',
] as const;
export type DelayReason = (typeof delayReasons)[number];

/** When each stage really ended. Null means it has not. */
export type Timeline = {
  id: string;
  status: OrderStatus;
  created_at: Date;
  promised_at: Date;
  paid_at: Date | null;
  ready_at: Date | null;
  assigned_at: Date | null;
  picked_up_at: Date | null;
  delivered_at: Date | null;
  prep_seconds: number;
  travel_seconds: number;
  /** Offers that were declined or ran out, and the time they used up. */
  missed_offers: number;
  missed_offer_seconds: number;
};

export type Delay = { late: boolean; minutes_late: number; reason: DelayReason | null };

/**
 * Compares each stage with the time the promise allowed for it, and blames the stage that
 * went over by the most. The allowances add up to the promise made in orders/create.ts,
 * so a late order always has at least one stage that went over.
 */
export function classifyDelay(
  t: Timeline,
  now: Date,
  live: { etaSeconds: number | null; riderOnline: boolean | null },
): Delay {
  if (t.status === 'CANCELLED') return { late: false, minutes_late: 0, reason: null };

  const end = t.delivered_at?.getTime() ?? now.getTime() + (live.etaSeconds ?? 0) * 1000;
  const lateMs = end - t.promised_at.getTime();
  if (lateMs <= 0) return { late: false, minutes_late: 0, reason: null };

  const searching: DelayReason =
    t.ready_at && t.missed_offers > 0 && t.missed_offer_seconds * 2 >= ((t.assigned_at ?? now).getTime() - t.ready_at.getTime()) / 1000
      ? 'OFFERS_NOT_ACCEPTED'
      : 'NO_RIDER_AVAILABLE';
  const stages: { reason: DelayReason; from: Date | null; to: Date | null; allowed: number }[] = [
    { reason: 'PAYMENT_PENDING', from: t.created_at, to: t.paid_at, allowed: 60 },
    { reason: 'RESTAURANT_DELAY', from: t.paid_at, to: t.ready_at, allowed: t.prep_seconds },
    { reason: searching, from: t.ready_at, to: t.assigned_at, allowed: 2 * 60 },
    { reason: 'PICKUP_DELAY', from: t.assigned_at, to: t.picked_up_at, allowed: 7 * 60 },
    { reason: 'DELIVERY_DELAY', from: t.picked_up_at, to: t.delivered_at, allowed: t.travel_seconds },
  ];
  const started = stages.filter((s) => s.from);
  const current = started.at(-1)!;
  let worst = current;
  let worstOver = 0;
  for (const stage of started) {
    const over = ((stage.to ?? now).getTime() - stage.from!.getTime()) / 1000 - stage.allowed;
    if (over > worstOver) [worst, worstOver] = [stage, over];
  }
  const riderLost =
    live.riderOnline === false &&
    worst === current &&
    (worst.reason === 'PICKUP_DELAY' || worst.reason === 'DELIVERY_DELAY');
  return {
    late: true,
    minutes_late: Math.ceil(lateMs / 60_000),
    reason: riderLost ? 'RIDER_OFFLINE' : worst.reason,
  };
}

export async function loadTimelines(orderIds: string[]): Promise<Timeline[]> {
  if (orderIds.length === 0) return [];
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT o.id, o.status, o.created_at, o.promised_at, o.ready_at, o.delivery_lat, o.delivery_lng,
            r.lat, r.lng, r.prep_minutes, p.paid_at, h.picked_up_at, h.delivered_at,
            f.assigned_at, COALESCE(f.missed, 0) AS missed_offers, COALESCE(f.missed_seconds, 0) AS missed_offer_seconds
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     LEFT JOIN payments p ON p.order_id = o.id
     LEFT JOIN (
       SELECT order_id,
              MAX(CASE WHEN to_status = 'PICKED_UP' THEN created_at END) AS picked_up_at,
              MAX(CASE WHEN to_status = 'DELIVERED' THEN created_at END) AS delivered_at
       FROM order_status_history WHERE order_id IN (?) GROUP BY order_id
     ) h ON h.order_id = o.id
     LEFT JOIN (
       SELECT order_id,
              MAX(CASE WHEN status = 'ACCEPTED' THEN responded_at END) AS assigned_at,
              SUM(status IN ('REJECTED', 'EXPIRED')) AS missed,
              SUM(CASE WHEN status IN ('REJECTED', 'EXPIRED')
                  THEN TIMESTAMPDIFF(SECOND, created_at, responded_at) ELSE 0 END) AS missed_seconds
       FROM rider_offers WHERE order_id IN (?) GROUP BY order_id
     ) f ON f.order_id = o.id
     WHERE o.id IN (?)`,
    [orderIds, orderIds, orderIds],
  );
  return rows.map(({ lat, lng, delivery_lat, delivery_lng, prep_minutes, ...row }) => ({
    ...(row as Omit<Timeline, 'prep_seconds' | 'travel_seconds'>),
    prep_seconds: prep_minutes * 60,
    travel_seconds: travelSeconds({ lat, lng }, { lat: delivery_lat, lng: delivery_lng }),
  }));
}
