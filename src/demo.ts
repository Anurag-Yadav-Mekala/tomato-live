import type { RowDataPacket } from 'mysql2/promise';
import { register } from './auth/service.js';
import { config } from './config.js';
import { pool } from './db.js';
import { logger } from './logger.js';
import { addMenuItem } from './restaurants/service.js';

const menus = {
  'Dosa Corner': [['Masala Dosa', 9_000], ['Idli Vada', 7_000], ['Filter Coffee', 4_000]],
  'Biryani House': [['Chicken Biryani', 26_000], ['Paneer Biryani', 22_000], ['Raita', 5_000]],
} as const;

/** Creates demo accounts for the web app, once. The password comes from the environment. */
export async function seedDemo() {
  const password = config.DEMO_PASSWORD;
  if (!password) return;
  const [found] = await pool.query<RowDataPacket[]>("SELECT 1 FROM users WHERE email = 'customer@demo.test'");
  if (found.length > 0) return;

  const places = [{ lat: 12.9756, lng: 77.6050 }, { lat: 12.9698, lng: 77.6100 }];
  for (const [i, [name, items]] of Object.entries(menus).entries()) {
    const { user } = await register({
      role: 'restaurant', name, email: `restaurant${i + 1}@demo.test`, password,
      address: 'MG Road, Bengaluru', location: places[i]!, prep_minutes: 15,
    });
    for (const [item, price] of items) {
      await addMenuItem(user.id, { name: item, price, description: null, is_available: true });
    }
  }
  for (const n of [1, 2]) await register({ role: 'rider', name: `Demo rider ${n}`, email: `rider${n}@demo.test`, password });
  await register({
    role: 'customer', name: 'Demo customer', email: 'customer@demo.test', password,
    address: 'Indiranagar, Bengaluru', location: { lat: 12.9719, lng: 77.6412 },
  });
  logger.info('demo accounts created');
}
