import { expect, it } from 'vitest';
import { roles } from '../src/auth/tokens.js';
import { checkTransition, orderStatuses } from '../src/orders/transitions.js';

const legal = [
  'PLACED>ACCEPTED: restaurant admin',
  'PLACED>CANCELLED: customer restaurant admin',
  'ACCEPTED>READY: restaurant admin',
  'ACCEPTED>CANCELLED: customer restaurant admin',
  'READY>PICKED_UP: rider admin',
  'READY>CANCELLED: restaurant admin',
  'PICKED_UP>DELIVERED: rider admin',
];

it('allows exactly these moves and roles, out of every combination', () => {
  const found: string[] = [];
  for (const from of orderStatuses) {
    for (const to of orderStatuses) {
      const allowed = roles.filter((role) => checkTransition(from, to, role) === 'ok');
      if (allowed.length) found.push(`${from}>${to}: ${allowed.join(' ')}`);
      else expect(roles.map((role) => checkTransition(from, to, role))).toEqual(roles.map(() => 'illegal'));
    }
  }
  expect(found).toEqual(legal);
});
