import { Check, Clock3, X } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import type { OrderStatus } from '../shared/types';

export type Stats = {
  orders: Record<OrderStatus, number>;
  waiting_for_rider: number;
  oldest_wait_seconds: number | null;
  riders_online: number;
  payments: { received: number; refunded: number };
  offers: { accepted: number; rejected: number; expired: number; batched: number };
  average_assign_seconds: number | null;
};
export type DelayReport = {
  late_orders: number;
  by_reason: Record<string, number>;
  orders: { order_id: string; status: OrderStatus; minutes_late: number; reason: string; promised_at: string }[];
};
export type Offer = {
  offer_id: string; order_id: string; rider_id: string; rider_name: string; distance_m: number; batched: boolean; created_at: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
};

export const statuses: OrderStatus[] = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'];
export const reasonText: Record<string, string> = {
  PAYMENT_PENDING: 'Slow payment', RESTAURANT_DELAY: 'Restaurant slow', NO_RIDER_AVAILABLE: 'No rider free',
  OFFERS_NOT_ACCEPTED: 'Riders did not accept', PICKUP_DELAY: 'Slow pickup', RIDER_OFFLINE: 'Rider offline', DELIVERY_DELAY: 'Slow delivery',
};
export const offerBadge: Record<Offer['status'], [icon: ComponentType, tone: string, label: string]> = {
  PENDING: [Clock3, 'info', 'Waiting'], ACCEPTED: [Check, 'good', 'Accepted'], REJECTED: [X, 'warning', 'Declined'],
  EXPIRED: [Clock3, 'warning', 'Expired'], CANCELLED: [X, 'neutral', 'Withdrawn'],
};
export const wait = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);

/** Column names that start with '#' are numbers and align right. */
export const Table = ({ head, children }: { head: string[]; children: ReactNode }) => (
  <div className="table-box"><table>
    <thead><tr>{head.map((h) => <th key={h} className={h.startsWith('#') ? 'number' : undefined}>{h.replace('#', '') || <span className="sr-only">Actions</span>}</th>)}</tr></thead>
    <tbody>{children}</tbody>
  </table></div>
);
