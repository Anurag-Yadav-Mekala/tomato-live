import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db.js';
import { AppError } from '../errors.js';
import { registry } from '../openapi.js';
import { locationSchema } from '../validation.js';
import { getPositions, onlineRiderIds } from './locations.js';

export const riderSchema = registry.register(
  'Rider',
  z.object({
    id: z.uuid(),
    name: z.string(),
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
      capacity: row.capacity,
      active_orders: row.active_orders,
      reserved_slots: row.reserved_slots,
      online: position?.online ?? false,
      location: position?.location ?? null,
      last_seen: position?.lastSeen.toISOString() ?? null,
    };
  });
}

const SELECT_RIDERS = 'SELECT r.*, u.name FROM riders r JOIN users u ON u.id = r.id';

export async function getRider(id: string): Promise<Rider> {
  const [rows] = await pool.query<RowDataPacket[]>(`${SELECT_RIDERS} WHERE r.id = ?`, [id]);
  const [rider] = await toRiders(rows);
  if (!rider) throw new AppError(404, 'NOT_FOUND', 'Rider not found');
  return rider;
}

/** Online riders first, then the newest, for the admin dashboard. */
export async function listRiders(): Promise<Rider[]> {
  const online = await onlineRiderIds(200);
  const [rows] = await pool.query<RowDataPacket[]>(
    `${SELECT_RIDERS} ORDER BY r.id IN (?) DESC, u.created_at DESC, r.id LIMIT 200`,
    [online.length > 0 ? online : ['']],
  );
  return toRiders(rows);
}
