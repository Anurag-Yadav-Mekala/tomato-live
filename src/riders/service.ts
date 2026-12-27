import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import type { Source } from '../admin/queries.js';
import { pool } from '../db.js';
import { AppError } from '../errors.js';
import { registry } from '../openapi.js';
import { listOffers, rejectOffer } from '../dispatch/offers.js';
import { locationSchema, vehicleNumberSchema, vehicleTypes } from '../validation.js';
import { forgetPosition, getPositions, onlineRiderIds } from './locations.js';

export const riderSchema = registry.register(
  'Rider',
  z.object({
    id: z.uuid(),
    name: z.string(),
    phone: z.string().nullable(),
    vehicle_type: z.enum(vehicleTypes).nullable(),
    vehicle_number: z.string().nullable(),
    is_test: z.boolean().meta({ description: 'Created for evaluation' }),
    capacity: z.number().int(),
    active_orders: z.number().int(),
    reserved_slots: z.number().int().meta({ description: 'Slots held by offers waiting for an answer' }),
    online: z.boolean(),
    location: locationSchema.nullable(),
    last_seen: z.iso.datetime().nullable(),
  }),
);
export type Rider = z.infer<typeof riderSchema>;

async function toRiders(rows: RowDataPacket[]): Promise<Rider[]> {
  const positions = await getPositions(rows.map((r) => r.id));
  return rows.map((row) => {
    const position = positions.get(row.id);
    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      vehicle_type: row.vehicle_type,
      vehicle_number: row.vehicle_number,
      is_test: Boolean(row.is_eval),
      capacity: row.capacity,
      active_orders: row.active_orders,
      reserved_slots: row.reserved_slots,
      online: position?.online ?? false,
      location: position?.location ?? null,
      last_seen: position?.lastSeen.toISOString() ?? null,
    };
  });
}

const SELECT_RIDERS = 'SELECT r.*, u.name, u.phone, u.is_eval FROM riders r JOIN users u ON u.id = r.id';

export async function getRider(id: string): Promise<Rider> {
  const [rows] = await pool.query<RowDataPacket[]>(`${SELECT_RIDERS} WHERE r.id = ?`, [id]);
  const [rider] = await toRiders(rows);
  if (!rider) throw new AppError(404, 'NOT_FOUND', 'Rider not found');
  return rider;
}

/** Online riders first, then the newest, for the admin dashboard. */
export async function listRiders(source?: Source): Promise<Rider[]> {
  const online = await onlineRiderIds(200);
  const [rows] = await pool.query<RowDataPacket[]>(
    `${SELECT_RIDERS} ${source ? `WHERE u.is_eval = ${source === 'test' ? 1 : 0}` : ''}
     ORDER BY r.id IN (?) DESC, u.created_at DESC, r.id LIMIT 200`,
    [online.length > 0 ? online : ['']],
  );
  return toRiders(rows);
}

export const updateRiderSchema = z
  .object({
    capacity: z.number().int().min(1).max(5).meta({ description: 'How many orders you carry at once' }),
    vehicle_type: z.enum(vehicleTypes),
    vehicle_number: vehicleNumberSchema.nullable(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export async function updateRider(id: string, changes: z.infer<typeof updateRiderSchema>): Promise<Rider> {
  // One statement, so the check and the change cannot be split by a new offer.
  const [result] = await pool.query<ResultSetHeader>(
    'UPDATE riders SET ? WHERE id = ? AND active_orders + reserved_slots <= ?',
    [changes, id, changes.capacity ?? 1_000],
  );
  if (result.affectedRows === 0) {
    await getRider(id); // 404 when there is no such rider
    throw new AppError(409, 'CAPACITY_IN_USE', 'You already have more orders than that. Finish one first');
  }
  return getRider(id);
}

/** Stops new offers at once, instead of 60 seconds after the last ping. */
export async function goOffline(id: string): Promise<Rider> {
  const rider = await getRider(id);
  if (rider.active_orders > 0) {
    throw new AppError(409, 'DELIVERIES_IN_PROGRESS', 'Finish your deliveries before you go offline');
  }
  await forgetPosition(id);
  for (const offer of await listOffers(id)) {
    // It may expire or be answered in the meantime, which is just as good.
    await rejectOffer(id, offer.offer_id).catch(() => {});
  }
  return getRider(id);
}

export const riderSummarySchema = z.object({
  delivered_today: z.number().int(),
  delivered_week: z.number().int(),
  offers_accepted: z.number().int().meta({ description: 'Last 7 days' }),
  offers_total: z.number().int().meta({ description: 'Answered or missed, last 7 days' }),
  average_delivery_minutes: z.number().nullable().meta({ description: 'From pickup to delivery, last 7 days' }),
});

/** "Today" is the last 24 hours, so it does not depend on a time zone. */
export async function riderSummary(id: string): Promise<z.infer<typeof riderSummarySchema>> {
  const [[deliveries], [offers]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS week, COALESCE(SUM(d.created_at > NOW(3) - INTERVAL 24 HOUR), 0) AS today,
              AVG(TIMESTAMPDIFF(SECOND, p.created_at, d.created_at)) / 60 AS minutes
       FROM orders o JOIN order_status_history d ON d.order_id = o.id AND d.to_status = 'DELIVERED'
       JOIN order_status_history p ON p.order_id = o.id AND p.to_status = 'PICKED_UP'
       WHERE o.rider_id = ? AND o.status = 'DELIVERED' AND d.created_at > NOW(3) - INTERVAL 7 DAY`,
      [id],
    ),
    pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total, COALESCE(SUM(status = 'ACCEPTED'), 0) AS accepted FROM rider_offers
       WHERE rider_id = ? AND status IN ('ACCEPTED', 'REJECTED', 'EXPIRED') AND created_at > NOW(3) - INTERVAL 7 DAY`,
      [id],
    ),
  ]);
  const d = deliveries[0]!;
  return {
    delivered_today: Number(d.today),
    delivered_week: d.week,
    offers_accepted: Number(offers[0]!.accepted),
    offers_total: offers[0]!.total,
    average_delivery_minutes: d.minutes === null ? null : Number(Number(d.minutes).toFixed(1)),
  };
}
