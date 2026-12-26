import type { AuthUser } from '../auth/tokens.js';
import { distanceMetres } from '../geo.js';
import { getOrder } from '../orders/queries.js';
import type { Order } from '../orders/schemas.js';
import { buildTracking, loadTrackedOrder } from '../tracking/snapshot.js';
import type { Tracking } from '../tracking/snapshot.js';
import { classifyDelay, loadTimelines } from './delay.js';
import type { DelayReason } from './delay.js';

// Read-only tools. Each loads real data, checks that the user may see it, and writes its own
// sentences from that data. The AI only chooses which tool to run, so it cannot invent facts.

export type ToolResult = { facts: Record<string, unknown>; answer: string };

const minutes = (seconds: number) => {
  const n = Math.max(1, Math.round(seconds / 60));
  return `${n} minute${n === 1 ? '' : 's'}`;
};
const minutesSince = (iso: string) => minutes((Date.now() - new Date(iso).getTime()) / 1000);
const kilometres = (metres: number) => `${Math.max(0.1, metres / 1000).toFixed(1)} km`;

async function load(user: AuthUser, orderId: string) {
  const order = await getOrder(user, orderId); // refuses orders that are not the user's
  return { order, tracking: await buildTracking(await loadTrackedOrder(orderId)) };
}

function describeStatus(order: Order, tracking: Tracking): string {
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

function describeEta(tracking: Tracking): string {
  if (tracking.eta_seconds !== null) {
    const first = tracking.deliveries_before_yours ? ', after another delivery on the way' : '';
    return ` It should arrive in about ${minutes(tracking.eta_seconds)}${first}.`;
  }
  if (tracking.eta_unavailable_reason === 'RIDER_OFFLINE') {
    const since = tracking.rider_last_seen ? ` for ${minutesSince(tracking.rider_last_seen)}` : '';
    return ` We have not heard from the rider${since}, so there is no arrival estimate right now.`;
  }
  return '';
}

async function getOrderStatus(user: AuthUser, orderId: string): Promise<ToolResult> {
  const { order, tracking } = await load(user, orderId);
  return {
    facts: {
      status: order.status,
      payment_status: order.payment_status,
      eta_seconds: tracking.eta_seconds,
      promised_at: order.promised_at,
    },
    answer: describeStatus(order, tracking) + describeEta(tracking),
  };
}

async function getRiderTracking(user: AuthUser, orderId: string): Promise<ToolResult> {
  const { order, tracking } = await load(user, orderId);
  let where = '';
  if (tracking.rider_location && tracking.rider_online) {
    where =
      order.status === 'PICKED_UP'
        ? ` The rider is about ${kilometres(distanceMetres(tracking.rider_location, order.delivery.location))} from you.`
        : ` The rider is about ${kilometres(distanceMetres(tracking.rider_location, order.pickup.location))} from the restaurant.`;
  }
  return {
    facts: {
      status: order.status,
      rider_assigned: tracking.rider_id !== null,
      rider_online: tracking.rider_online,
      rider_location: tracking.rider_location,
      rider_last_seen: tracking.rider_last_seen,
      eta_seconds: tracking.eta_seconds,
    },
    answer: describeStatus(order, tracking) + where + describeEta(tracking),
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

async function getDelayReason(user: AuthUser, orderId: string): Promise<ToolResult> {
  const { order, tracking } = await load(user, orderId);
  const [timeline] = await loadTimelines([orderId]);
  const delay = classifyDelay(timeline!, new Date(), {
    etaSeconds: tracking.eta_seconds,
    riderOnline: tracking.rider_online,
  });
  let verdict = '';
  if (delay.late) {
    const verb = order.status === 'DELIVERED' ? 'It arrived' : 'It is running';
    verdict = ` ${verb} about ${minutes(delay.minutes_late * 60)} late because ${explanations[delay.reason!]}.`;
  } else if (order.status === 'DELIVERED') {
    verdict = ' It arrived on time.';
  } else if (order.status !== 'CANCELLED') {
    const left = (new Date(order.promised_at).getTime() - Date.now()) / 1000;
    verdict = ` It is not late: it is due within ${minutes(left)}.`;
  }
  return {
    facts: { status: order.status, ...delay, eta_seconds: tracking.eta_seconds, promised_at: order.promised_at },
    answer: describeStatus(order, tracking) + verdict + describeEta(tracking),
  };
}

export const tools = {
  getOrderStatus: {
    description: 'Current status of the order. Use for "where is my order", "is it ready", payment or refund questions.',
    run: getOrderStatus,
  },
  getRiderTracking: {
    description: 'Where the rider is, how far away, and the arrival estimate. Use for questions about the rider or arrival time.',
    run: getRiderTracking,
  },
  getDelayReason: {
    description: 'Whether the order is late and why. Use for "why is it late", "why so slow", complaints about waiting.',
    run: getDelayReason,
  },
} as const;
export type ToolName = keyof typeof tools;
export const toolNames = Object.keys(tools) as [ToolName, ...ToolName[]];
