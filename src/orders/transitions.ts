import type { Role } from '../auth/tokens.js';

export const orderStatuses = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] as const;
export type OrderStatus = (typeof orderStatuses)[number];

/** The whole state machine: current status -> next status -> roles that may do it. */
const transitions: Record<OrderStatus, Partial<Record<OrderStatus, Role[]>>> = {
  PLACED: {
    ACCEPTED: ['restaurant', 'admin'],
    CANCELLED: ['customer', 'restaurant', 'admin'],
  },
  ACCEPTED: {
    READY: ['restaurant', 'admin'],
    CANCELLED: ['customer', 'restaurant', 'admin'],
  },
  READY: {
    PICKED_UP: ['rider', 'admin'],
    CANCELLED: ['restaurant', 'admin'],
  },
  PICKED_UP: { DELIVERED: ['rider', 'admin'] },
  DELIVERED: {},
  CANCELLED: {},
};

export type TransitionResult = 'ok' | 'illegal' | 'forbidden';

export function checkTransition(from: OrderStatus, to: OrderStatus, role: Role): TransitionResult {
  const allowed = transitions[from][to];
  if (!allowed) return 'illegal';
  return allowed.includes(role) ? 'ok' : 'forbidden';
}
