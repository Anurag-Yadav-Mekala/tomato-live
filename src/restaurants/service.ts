import { randomUUID } from 'node:crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { travelSeconds } from '../geo.js';
import { registry } from '../openapi.js';
import { cuisinesSchema, locationSchema, phoneSchema } from '../validation.js';
import type { Location } from '../validation.js';
import { photos } from './photos.js';

export const restaurantSchema = registry.register(
  'Restaurant',
  z.object({
    id: z.uuid(),
    name: z.string(),
    address: z.string(),
    location: locationSchema,
    prep_minutes: z.number().int(),
    description: z.string().nullable(),
    cuisines: z.array(z.string()),
    image: z.string().nullable().meta({ description: 'A photo name: /food/{image}.jpg' }),
    is_open: z.boolean(),
    vegetarian: z.boolean().meta({ description: 'Every item is marked vegetarian' }),
    item_count: z.number().int().meta({ description: 'Available items' }),
    price_from: z.number().int().nullable().meta({ description: 'Cheapest available item, in paise' }),
    delivery_minutes: z.number().int().nullable().meta({ description: 'Estimate for the location sent: cooking plus the ride' }),
    matching_items: z.array(z.string()).meta({ description: 'Items that match the search' }),
  }),
);
export type Restaurant = z.infer<typeof restaurantSchema>;

export const listRestaurantsQuery = z.object({
  q: z.string().trim().max(60).optional().meta({ description: 'Search names, cuisines and dishes' }),
  lat: z.coerce.number().min(-85).max(85).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

export const menuItemSchema = registry.register(
  'MenuItem',
  z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    price: z.number().int().meta({ description: 'Integer paise' }),
    is_available: z.boolean(),
    category: z.string(),
    is_veg: z.boolean().nullable().meta({ description: 'null when the restaurant has not said' }),
    image: z.string().nullable().meta({ description: 'A photo name: /food/{image}.jpg' }),
  }),
);
export type MenuItem = z.infer<typeof menuItemSchema>;

const menuFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable(),
  price: z.number().int().positive().max(10_000_000).meta({ description: 'Integer paise' }),
  is_available: z.boolean(),
  category: z.string().trim().min(1).max(60),
  is_veg: z.boolean().nullable(),
  image: z.enum(photos).nullable(),
};
export const createMenuItemSchema = z.object({
  ...menuFields,
  description: menuFields.description.default(null),
  is_available: menuFields.is_available.default(true),
  category: menuFields.category.default('Menu'),
  is_veg: menuFields.is_veg.default(null),
  image: menuFields.image.default(null),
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
    category: row.category,
    is_veg: row.is_veg === null ? null : Boolean(row.is_veg),
    image: row.image,
  };
}

const SELECT_RESTAURANTS = `
  SELECT r.*, COALESCE(m.items, 0) AS items, m.price_from, COALESCE(m.vegetarian, 0) AS vegetarian
  FROM restaurants r JOIN users u ON u.id = r.id
  LEFT JOIN (SELECT restaurant_id, COUNT(*) AS items, MIN(price) AS price_from, MIN(COALESCE(is_veg, 0)) AS vegetarian
             FROM menu_items WHERE is_available AND NOT is_removed GROUP BY restaurant_id) m ON m.restaurant_id = r.id`;

function toRestaurant(r: RowDataPacket, near: Location | null, matching: string[]): Restaurant {
  const location = { lat: r.lat as number, lng: r.lng as number };
  return {
    id: r.id,
    name: r.name,
    address: r.address,
    location,
    prep_minutes: r.prep_minutes,
    description: r.description,
    cuisines: r.cuisines ? r.cuisines.split(',') : [],
    image: r.image,
    is_open: Boolean(r.is_open),
    vegetarian: Boolean(r.vegetarian),
    item_count: r.items,
    price_from: r.price_from,
    delivery_minutes: near ? Math.round(r.prep_minutes + travelSeconds(location, near) / 60) : null,
    matching_items: matching,
  };
}

/** Eval restaurants are left out, so test data never shows up for real customers. */
export async function listRestaurants(query: z.infer<typeof listRestaurantsQuery> = {}) {
  const like = query.q ? `%${query.q.replace(/[\\%_]/g, '\\$&')}%` : null;
  const [[rows], [items]] = await Promise.all([
    pool.query<RowDataPacket[]>(`${SELECT_RESTAURANTS} WHERE NOT u.is_eval ORDER BY r.is_open DESC, r.name, r.id LIMIT 200`),
    like
      ? pool.query<RowDataPacket[]>(
          `SELECT i.restaurant_id, i.name FROM menu_items i JOIN users u ON u.id = i.restaurant_id
           WHERE NOT u.is_eval AND i.is_available AND NOT i.is_removed AND (i.name LIKE ? OR i.category LIKE ?) LIMIT 500`,
          [like, like],
        )
      : ([[]] as unknown as [RowDataPacket[]]),
  ]);
  const matches = Map.groupBy(items, (i) => i.restaurant_id as string);
  const near = query.lat !== undefined && query.lng !== undefined ? { lat: query.lat, lng: query.lng } : null;
  const text = query.q?.toLowerCase();
  return rows
    .map((r) => toRestaurant(r, near, (matches.get(r.id) ?? []).slice(0, 3).map((i) => i.name as string)))
    .filter((r) => !text || r.matching_items.length > 0 || `${r.name} ${r.cuisines.join(' ')}`.toLowerCase().includes(text));
}

export async function getRestaurant(id: string): Promise<Restaurant> {
  const [rows] = await pool.query<RowDataPacket[]>(`${SELECT_RESTAURANTS} WHERE r.id = ?`, [id]);
  if (!rows[0]) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');
  return toRestaurant(rows[0], null, []);
}

export const profileSchema = restaurantSchema.extend({ owner_name: z.string().nullable(), phone: z.string().nullable() });

/** Everything about a restaurant, for its owner. */
export async function getProfile(id: string): Promise<z.infer<typeof profileSchema>> {
  const [restaurant, [rows]] = await Promise.all([
    getRestaurant(id),
    pool.query<RowDataPacket[]>('SELECT r.owner_name, u.phone FROM restaurants r JOIN users u ON u.id = r.id WHERE r.id = ?', [id]),
  ]);
  return { ...restaurant, owner_name: rows[0]!.owner_name, phone: rows[0]!.phone };
}

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    owner_name: z.string().trim().min(1).max(120),
    phone: phoneSchema,
    description: z.string().trim().max(500).nullable(),
    cuisines: cuisinesSchema,
    image: z.enum(photos).nullable(),
    address: z.string().trim().min(1).max(255),
    location: locationSchema,
    prep_minutes: z.number().int().min(1).max(120),
    is_open: z.boolean().meta({ description: 'A closed restaurant gets no new orders' }),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export async function updateProfile(id: string, input: z.infer<typeof updateProfileSchema>) {
  const { phone, location, cuisines, ...rest } = input;
  const restaurant = { ...rest, ...location, ...(cuisines && { cuisines: cuisines.join(',') }) };
  // The name is also the account's name.
  const user = { ...(rest.name && { name: rest.name }), ...(phone && { phone }) };
  await withTransaction(async (conn) => {
    if (Object.keys(user).length > 0) await conn.query('UPDATE users SET ? WHERE id = ?', [user, id]);
    if (Object.keys(restaurant).length > 0) await conn.query('UPDATE restaurants SET ? WHERE id = ?', [restaurant, id]);
  });
  return getProfile(id);
}

export const summarySchema = z
  .object({
    orders: z.number().int(),
    delivered: z.number().int(),
    cancelled: z.number().int(),
    sales: z.number().int().meta({ description: 'Paid orders that were not cancelled, in paise' }),
    average_prep_minutes: z.number().nullable().meta({ description: 'From accepting an order to marking it ready' }),
    top_items: z.array(z.object({ name: z.string(), quantity: z.number().int() })),
  })
  .meta({ description: 'The last 24 hours' });

export async function restaurantSummary(id: string): Promise<z.infer<typeof summarySchema>> {
  const recent = 'o.restaurant_id = ? AND o.created_at > NOW(3) - INTERVAL 24 HOUR';
  const [[totals], [top]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(o.status = 'DELIVERED'), 0) AS delivered,
              COALESCE(SUM(o.status = 'CANCELLED'), 0) AS cancelled, COALESCE(SUM(IF(o.payment_status = 'PAID', o.total, 0)), 0) AS sales,
              AVG(TIMESTAMPDIFF(SECOND, h.created_at, o.ready_at)) / 60 AS prep
       FROM orders o LEFT JOIN order_status_history h ON h.order_id = o.id AND h.to_status = 'ACCEPTED' WHERE ${recent}`,
      [id],
    ),
    pool.query<RowDataPacket[]>(
      `SELECT i.name, SUM(i.quantity) AS quantity FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE ${recent} AND o.payment_status = 'PAID' GROUP BY i.name ORDER BY quantity DESC, i.name LIMIT 5`,
      [id],
    ),
  ]);
  const t = totals[0]!;
  return {
    orders: t.orders,
    delivered: Number(t.delivered),
    cancelled: Number(t.cancelled),
    sales: Number(t.sales),
    average_prep_minutes: t.prep === null ? null : Number(Number(t.prep).toFixed(1)),
    top_items: top.map((i) => ({ name: i.name, quantity: Number(i.quantity) })),
  };
}

export async function getMenu(restaurantId: string) {
  const [found] = await pool.query<RowDataPacket[]>('SELECT 1 FROM restaurants WHERE id = ?', [restaurantId]);
  if (found.length === 0) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found');
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT * FROM menu_items WHERE restaurant_id = ? AND NOT is_removed ORDER BY category, name, id',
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
    'UPDATE menu_items SET ? WHERE id = ? AND restaurant_id = ? AND NOT is_removed',
    [changes, itemId, restaurantId],
  );
  if (result.affectedRows === 0) throw new AppError(404, 'NOT_FOUND', 'Menu item not found');
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM menu_items WHERE id = ?', [itemId]);
  return toMenuItem(rows[0]!);
}

/** Takes an item off the menu for good. Past orders keep their own copy of its name and price. */
export async function removeMenuItem(restaurantId: string, itemId: string) {
  const [result] = await pool.query<ResultSetHeader>(
    'UPDATE menu_items SET is_removed = TRUE, is_available = FALSE WHERE id = ? AND restaurant_id = ? AND NOT is_removed',
    [itemId, restaurantId],
  );
  if (result.affectedRows === 0) throw new AppError(404, 'NOT_FOUND', 'Menu item not found');
}
