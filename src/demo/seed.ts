import { randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { register } from '../auth/service.js';
import { config } from '../config.js';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { customers, restaurants, riders } from './data.js';

/** Demo accounts are kept apart from evaluation actors. See dispatch/pools.ts. */
const markDemo = () => pool.query("UPDATE users SET is_demo = TRUE WHERE NOT is_eval AND NOT is_demo AND email LIKE '%@demo.test'");

async function findUser(email: string): Promise<string | undefined> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id FROM users WHERE email = ? AND NOT is_eval', [email]);
  return rows[0]?.id;
}

/**
 * Creates the demo accounts that are missing. An account that has a phone number is complete, so
 * it is left alone, and changes made in the app survive a restart. The password comes from the
 * environment, and evaluation actors are never touched.
 */
export async function seedDemo() {
  const password = config.DEMO_PASSWORD;
  if (!password) return;
  let changed = 0;

  /** Returns the id to fill in, or nothing when the account is already complete. */
  const prepare = async (email: string, name: string, phone: string, create: () => ReturnType<typeof register>) => {
    const existing = await findUser(email);
    const id = existing ?? (await create()).user.id;
    const [rows] = await pool.query<RowDataPacket[]>('SELECT phone FROM users WHERE id = ?', [id]);
    if (rows[0]?.phone) return undefined;
    changed++;
    return { id, finish: () => pool.query('UPDATE users SET name = ?, phone = ? WHERE id = ?', [name, phone, id]) };
  };

  for (const [i, r] of restaurants.entries()) {
    const email = `restaurant${i + 1}@demo.test`;
    const account = await prepare(email, r.name, r.phone, () =>
      register({
        role: 'restaurant', name: r.name, email, password, address: r.address,
        location: { lat: r.lat, lng: r.lng }, prep_minutes: r.prep, cuisines: r.cuisines,
      }),
    );
    if (!account) continue;
    await pool.query('UPDATE restaurants SET ? WHERE id = ?', [
      {
        name: r.name, owner_name: r.owner, description: r.description, cuisines: r.cuisines.join(','), image: r.image,
        address: r.address, lat: r.lat, lng: r.lng, prep_minutes: r.prep,
      },
      account.id,
    ]);
    const [existing] = await pool.query<RowDataPacket[]>('SELECT id, name FROM menu_items WHERE restaurant_id = ?', [account.id]);
    const byName = new Map(existing.map((m) => [m.name as string, m.id as string]));
    for (const [category, dishes] of Object.entries(r.menu)) {
      for (const [name, rupees, is_veg, image, description] of dishes) {
        const values = { category, is_veg, image, description };
        const id = byName.get(name);
        if (id) await pool.query('UPDATE menu_items SET ? WHERE id = ?', [values, id]);
        else await pool.query('INSERT INTO menu_items SET ?', [
          { id: randomUUID(), restaurant_id: account.id, name, price: rupees * 100, ...values },
        ]);
      }
    }
    await account.finish();
  }

  for (const [i, r] of riders.entries()) {
    const email = `rider${i + 1}@demo.test`;
    const account = await prepare(email, r.name, r.phone, () => register({ role: 'rider', name: r.name, email, password }));
    if (!account) continue;
    await pool.query('UPDATE riders SET vehicle_type = ?, vehicle_number = ? WHERE id = ?', [r.vehicle_type, r.vehicle_number, account.id]);
    await account.finish();
  }

  for (const c of customers) {
    const account = await prepare(c.email, c.name, c.phone, () =>
      register({ role: 'customer', name: c.name, email: c.email, password }),
    );
    if (!account) continue;
    const home = c.addresses[0]!;
    await pool.query('UPDATE customers SET address = ?, lat = ?, lng = ? WHERE id = ?', [home.address, home.lat, home.lng, account.id]);
    await pool.query('DELETE FROM customer_addresses WHERE customer_id = ?', [account.id]);
    await pool.query('INSERT INTO customer_addresses (id, customer_id, label, address, lat, lng) VALUES ?', [
      c.addresses.map((a) => [randomUUID(), account.id, a.label, a.address, a.lat, a.lng]),
    ]);
    await account.finish();
  }
  await markDemo();
  if (changed > 0) logger.info({ accounts: changed }, 'demo accounts prepared');
}
