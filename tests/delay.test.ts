import { describe, expect, it } from 'vitest';
import { classifyDelay } from '../src/support/delay.js';
import type { Timeline } from '../src/support/delay.js';

const start = Date.UTC(2026, 0, 1);
const at = (minute: number) => new Date(start + minute * 60_000);

/** 15 min cooking, 10 min handover and a 5 min ride: promised at minute 30. */
function timeline(fields: Partial<Timeline>): Timeline {
  return {
    id: 'x', status: 'PLACED', created_at: at(0), promised_at: at(30), paid_at: null, ready_at: null, assigned_at: null,
    picked_up_at: null, delivered_at: null, prep_seconds: 900, travel_seconds: 300, missed_offers: 0,
    missed_offer_seconds: 0, ...fields,
  };
}
const online = { etaSeconds: null, riderOnline: true };
const reason = (fields: Partial<Timeline>, minute = 40, live: Parameters<typeof classifyDelay>[2] = online) =>
  classifyDelay(timeline(fields), at(minute), live).reason;

describe('delay reasons', () => {
  it('blames the stage that went over the most', () => {
    expect(reason({})).toBe('PAYMENT_PENDING');
    expect(reason({ status: 'ACCEPTED', paid_at: at(1) })).toBe('RESTAURANT_DELAY');
    const ready = { status: 'READY', paid_at: at(1), ready_at: at(16) } as const;
    expect(reason(ready)).toBe('NO_RIDER_AVAILABLE');
    expect(reason({ ...ready, missed_offers: 30, missed_offer_seconds: 900 })).toBe('OFFERS_NOT_ACCEPTED');
    expect(reason({ ...ready, missed_offers: 1, missed_offer_seconds: 30 })).toBe('NO_RIDER_AVAILABLE');
    expect(reason({ ...ready, assigned_at: at(17) })).toBe('PICKUP_DELAY');
    const riding = { ...ready, status: 'PICKED_UP', assigned_at: at(17), picked_up_at: at(20) } as const;
    expect(reason(riding)).toBe('DELIVERY_DELAY');
    // The restaurant used 34 of 40 minutes, so the ride is not to blame.
    expect(reason({ status: 'PICKED_UP', paid_at: at(1), ready_at: at(35), assigned_at: at(35), picked_up_at: at(36) })).toBe(
      'RESTAURANT_DELAY',
    );
  });

  it('names an offline rider only while the rider is holding things up', () => {
    const offline = { etaSeconds: null, riderOnline: false };
    const riding = { status: 'PICKED_UP', paid_at: at(1), assigned_at: at(17), picked_up_at: at(20) } as const;
    expect(reason({ ...riding, ready_at: at(16) }, 40, offline)).toBe('RIDER_OFFLINE');
    expect(
      reason({ ...riding, ready_at: at(36), assigned_at: at(37), picked_up_at: at(38) }, 40, offline),
    ).toBe('RESTAURANT_DELAY');
  });

  it('counts lateness from the delivery time, or from the ETA while open', () => {
    const done = { status: 'DELIVERED', paid_at: at(1), ready_at: at(16), assigned_at: at(17), picked_up_at: at(20) } as const;
    expect(classifyDelay(timeline({ ...done, delivered_at: at(25) }), at(500), online).late).toBe(false);
    expect(classifyDelay(timeline({ ...done, delivered_at: at(42) }), at(500), online)).toEqual({
      late: true, minutes_late: 12, reason: 'DELIVERY_DELAY',
    });
    const open = timeline({ ...done, status: 'PICKED_UP' });
    expect(classifyDelay(open, at(21), { etaSeconds: 300, riderOnline: true }).late).toBe(false);
    expect(classifyDelay(open, at(21), { etaSeconds: 900, riderOnline: true })).toEqual({
      late: true, minutes_late: 6, reason: 'DELIVERY_DELAY',
    });
  });

  it('never calls a cancelled order late', () => {
    expect(classifyDelay(timeline({ status: 'CANCELLED' }), at(500), online)).toEqual({
      late: false, minutes_late: 0, reason: null,
    });
  });
});
