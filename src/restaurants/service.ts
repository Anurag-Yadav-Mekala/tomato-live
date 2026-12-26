import { randomUUID } from 'node:crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db.js';
import { AppError } from '../errors.js';
import { registry } from '../openapi.js';
import { locationSchema } from '../validation.js';

export const restaurantSchema = registry.register(
  'Restaurant',
  z.object({
    id: z.uuid(),
    name: z.string(),
    address: z.string(),
    location: locationSchema,
    prep_minutes: z.number().int(),
  }),
);

export const menuItemSchema = registry.register(
  'MenuItem',
  z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    price: z.number().int().meta({ description: 'Integer paise' }),
    is_available: z.boolean(),
  }),
);
export type MenuItem = z.infer<typeof menuItemSchema>;

const menuFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable(),
  price: z.number().int().positive().max(10_000_000).meta({ description: 'Integer paise' }),
  is_available: z.boolean(),
};
export const createMenuItemSchema = z.object({
  ...menuFields,
  description: menuFields.description.default(null),
  is_available: menuFields.is_available.default(true),
});
export const updateMenuItemSchema = z
  .object(menuFields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

function toMenuItem(row: RowDataPacket): MenuItem {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    price: row.price,
    is_available: Boolean(row.is_available),
  };
}

/** Eval restaurants are left out, so test data never shows up for real customers. */
export async function listRestaurants() {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT r.* FROM restaurants r JOIN users u ON u.id = r.id
     WHERE NOT u.is_eval ORDER BY r.name, r.id LIMIT 200`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    address: r.address,
    location: { lat: r.lat, lng: r.lng },
    prep_minutes: r.prep_minutes,
  }));
}

export async function getMenu(restaurantId: string) {
  const [found] = await pool.query<RowDataPacket[]>('SELECT 1 FROM restaurants WHERE id = ?', [restaurantId]);
  if (found.length === 0) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT * FROM menu_items WHERE restaurant_id = ? ORDER BY name, id',
    [restaurantId],
  );
  return rows.map(toMenuItem);
}

export async function addMenuItem(restaurantId: string, input: z.infer<typeof createMenuItemSchema>) {
  const item: MenuItem = { id: randomUUID(), ...input };
  await pool.query('INSERT INTO menu_items SET ?', [{ ...item, restaurant_id: restaurantId }]);
  return item;
}

export async function updateMenuItem(
  restaurantId: string,
  itemId: string,
  changes: z.infer<typeof updateMenuItemSchema>,
) {
  const [result] = await pool.query<ResultSetHeader>(
    'UPDATE menu_items SET ? WHERE id = ? AND restaurant_id = ?',
    [changes, itemId, restaurantId],
  );
  if (result.affectedRows === 0) throw new AppError(404, 'NOT_FOUND', 'Menu item not found');
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM menu_items WHERE id = ?', [itemId]);
  return toMenuItem(rows[0]!);
}
