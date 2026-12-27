import type { AuthUser } from '../auth/tokens.js';
import { distanceMetres } from '../geo.js';
import { getOrder } from '../orders/queries.js';
import type { Order } from '../orders/schemas.js';
import { checkTransition } from '../orders/transitions.js';
import { buildTracking, loadTrackedOrder } from '../tracking/snapshot.js';
import type { Tracking } from '../tracking/snapshot.js';
import type { Truth } from './check.js';
import { classifyDelay, loadTimelines } from './delay.js';
import type { Delay, DelayReason } from './delay.js';

// Read-only tools. Each one turns the order's real data into facts and plain sentences. These
// sentences are the only source for every reply, whether the AI rewords them or not.

export type ToolResult = { facts: Record<string, unknown>; lines: string[] };

/** Everything the tools may talk about, loaded once per question. */
export type OrderView = { order: Order; tracking: Tracking; delay: Delay };

/** Loads an order for this person. It refuses orders that are not theirs, so every tool does too. */
export async function loadView(user: AuthUser, orderId: string): Promise<OrderView> {
  const order = await getOrder(user, orderId);
  const [tracking, [timeline]] = await Promise.all([
    loadTrackedOrder(orderId).then(buildTracking),
    loadTimelines([orderId]),
  ]);
  const delay = classifyDelay(timeline!, new Date(), {
    etaSeconds: tracking.eta_basis === 'route' ? tracking.eta_seconds : null,
    riderOnline: tracking.rider_online,
  });
  return { order, tracking, delay };
}

const canCancel = (order: Order) => checkTransition(order.status, 'CANCELLED', 'customer') === 'ok';

/** What is true about this order, to check the AI's wording against. */
export const truthOf = ({ order, tracking, delay }: OrderView): Truth => ({
  status: order.status,
  payment: order.payment_status,
  late: delay.late,
  cancellable: canCancel(order),
  hasRider: tracking.rider_id !== null,
});

const minutes = (seconds: number) => {
  const n = Math.max(1, Math.round(seconds / 60));
  return `${n} minute${n === 1 ? '' : 's'}`;
};
const minutesSince = (iso: string) => {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  if (seconds < 7200) return minutes(seconds);
  return seconds < 172_800 ? `${Math.round(seconds / 3600)} hours` : `${Math.round(seconds / 86_400)} days`;
};
const kilometres = (metres: number) => `${Math.max(0.1, metres / 1000).toFixed(1)} km`;
const rupees = (paise: number) => `₹${(paise / 100).toFixed(paise % 100 ? 2 : 0)}`;

export function describeStatus({ order, tracking }: OrderView): string {
  const from = `Your order from ${order.pickup.name}`;
  switch (order.status) {
    case 'PLACED':
      return order.payment_status === 'PAID'
        ? `${from} is paid and waiting for the restaurant to accept it.`
        : `${from} is placed, but the payment has not gone through yet.`;
    case 'ACCEPTED':
      return `${from} has been accepted and the restaurant is preparing it.`;
    case 'READY':
      return tracking.rider_id
        ? `${from} is ready and a rider is on the way to collect it.`
        : `${from} is ready and we are finding a rider for it.`;
    case 'PICKED_UP':
      return `${from} has been picked up and is on its way to you.`;
    case 'DELIVERED':
      return `${from} was delivered ${minutesSince(order.history.at(-1)!.at)} ago.`;
    case 'CANCELLED':
      return `${from} was cancelled.${order.payment_status === 'REFUNDED' ? ' Your payment was refunded.' : ''}`;
  }
}

function describeEta({ order, tracking }: OrderView): string[] {
  if (order.payment_status === 'PENDING') return []; // nothing happens until it is paid
  if (tracking.eta_seconds !== null) {
    const first = tracking.deliveries_before_yours ? ', after another delivery on the way' : '';
    return [`It should arrive in about ${minutes(tracking.eta_seconds)}${first}.`];
  }
  if (tracking.eta_unavailable_reason === 'RIDER_OFFLINE') {
    const since = tracking.rider_last_seen ? ` for ${minutesSince(tracking.rider_last_seen)}` : '';
    return [`We have not heard from the rider${since}, so there is no arrival estimate right now.`];
  }
  return [];
}

function getOrderStatus(view: OrderView): ToolResult {
  const { order, tracking } = view;
  return {
    facts: { payment_status: order.payment_status, eta_seconds: tracking.eta_seconds, promised_at: order.promised_at },
    lines: [describeStatus(view), ...describeEta(view)],
  };
}

function getRiderTracking(view: OrderView): ToolResult {
  const { order, tracking } = view;
  const where: string[] = [];
  if (tracking.rider_location && tracking.rider_online) {
    const [to, name] = order.status === 'PICKED_UP' ? [order.delivery.location, 'you'] : [order.pickup.location, 'the restaurant'];
    where.push(`The rider is about ${kilometres(distanceMetres(tracking.rider_location, to))} from ${name}.`);
  } else if (!tracking.rider_id && order.status !== 'CANCELLED') {
    where.push(order.status === 'READY' ? 'No rider has accepted it yet.' : 'A rider is assigned once the food is ready.');
  }
  return {
    facts: {
      rider_assigned: tracking.rider_id !== null,
      rider_online: tracking.rider_online,
      rider_location: tracking.rider_location,
      rider_last_seen: tracking.rider_last_seen,
      eta_seconds: tracking.eta_seconds,
    },
    lines: [describeStatus(view), ...where, ...describeEta(view)],
  };
}

const explanations: Record<DelayReason, string> = {
  PAYMENT_PENDING: 'the payment took longer than expected',
  RESTAURANT_DELAY: 'the restaurant took longer than planned to prepare it',
  NO_RIDER_AVAILABLE: 'no rider was free nearby',
  OFFERS_NOT_ACCEPTED: 'nearby riders did not accept the delivery',
  PICKUP_DELAY: 'the rider took longer than planned to collect it',
  RIDER_OFFLINE: 'we lost contact with the rider',
  DELIVERY_DELAY: 'the ride to you is taking longer than planned',
};

function getDelayReason(view: OrderView): ToolResult {
  const { order, tracking, delay } = view;
  const left = (new Date(order.promised_at).getTime() - Date.now()) / 1000;
  const verdict: string[] = [];
  if (delay.late) {
    const verb = order.status === 'DELIVERED' ? 'It arrived' : 'It is running';
    verdict.push(`${verb} about ${minutes(delay.minutes_late * 60)} late because ${explanations[delay.reason!]}.`);
  } else if (order.status === 'DELIVERED') {
    verdict.push('It arrived on time.');
  } else if (order.status !== 'CANCELLED') {
    verdict.push(`It is not late: it is due within ${minutes(left)}.`);
  }
  // Two times for the same thing would only confuse, so the estimate is added when it says more.
  const eta = !delay.late && tracking.eta_basis === 'plan' ? [] : describeEta(view);
  return {
    facts: { ...delay, eta_seconds: tracking.eta_seconds, promised_at: order.promised_at },
    lines: [describeStatus(view), ...verdict, ...eta],
  };
}

function getPaymentStatus({ order }: OrderView): ToolResult {
  const amount = rupees(order.total);
  const line = {
    PENDING: order.status === 'CANCELLED'
      ? 'You were not charged for this order.'
      : `The payment of ${amount} has not gone through yet. You can pay on the order page.`,
    PAID: `Your payment of ${amount} was received.`,
    REFUNDED: `Your payment of ${amount} was refunded in full.`,
  }[order.payment_status];
  return { facts: { payment_status: order.payment_status, total: order.total }, lines: [line] };
}

function getCancellationOptions({ order }: OrderView): ToolResult {
  const paid = order.payment_status === 'PAID';
  const it = `your order from ${order.pickup.name}`;
  const lines = canCancel(order)
    ? [
        `You can still cancel ${it}, because the food is not ready yet.`,
        paid ? `If you cancel now, your ${rupees(order.total)} is refunded in full.` : 'You have not paid, so cancelling costs nothing.',
        'Use "Cancel order" on the order page.',
      ]
    : [
        {
          READY: `You cannot cancel ${it} any more, because the food is ready. Only the restaurant can cancel it before pickup.`,
          PICKED_UP: `You cannot cancel ${it} any more, because the rider already has your food.`,
          DELIVERED: `You cannot cancel ${it}, because it was delivered.`,
          CANCELLED: `Your order from ${order.pickup.name} was cancelled already.${order.payment_status === 'REFUNDED' ? ' Your payment was refunded.' : ''}`,
          PLACED: '', ACCEPTED: '', // both can be cancelled
        }[order.status],
      ];
  return {
    facts: { can_cancel: canCancel(order), payment_status: order.payment_status, refund_if_cancelled: canCancel(order) && paid ? order.total : 0 },
    lines,
  };
}

export const tools = {
  getOrderStatus: {
    description: 'Where the order is now and when it arrives. For "where is my food", "is it ready", "has it been picked up", "how much longer".',
    run: getOrderStatus,
  },
  getRiderTracking: {
    description: 'Whether there is a rider, how far away they are, and the arrival time. For questions about the rider.',
    run: getRiderTracking,
  },
  getDelayReason: {
    description: 'Whether the order is late and the real reason. For "why is it late", "why so slow", complaints about waiting.',
    run: getDelayReason,
  },
  getPaymentStatus: {
    description: 'Whether the order is paid or refunded, and the amount.',
    run: getPaymentStatus,
  },
  getCancellationOptions: {
    description: 'Whether the customer can cancel now, and what happens to their money if they do.',
    run: getCancellationOptions,
  },
} as const;
export type ToolName = keyof typeof tools;
export const toolNames = Object.keys(tools) as [ToolName, ...ToolName[]];
