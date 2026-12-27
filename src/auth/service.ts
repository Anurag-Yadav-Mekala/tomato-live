import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { RowDataPacket } from 'mysql2/promise';
import type { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';
import type { RegisterInput, User, updateUserSchema } from './schemas.js';
import { signToken } from './tokens.js';
import type { Role } from './tokens.js';

const BCRYPT_ROUNDS = 10;
// Compared when the email is unknown, so both cases take the same time.
const unknownUserHash = bcrypt.hashSync(randomUUID(), BCRYPT_ROUNDS);

function isDuplicate(err: unknown) {
  return (err as { code?: string }).code === 'ER_DUP_ENTRY';
}

function session(user: User, isDemo = false) {
  return { token: signToken({ id: user.id, role: user.role, isEval: false, isDemo }), user };
}

export async function register(input: RegisterInput) {
  const id = randomUUID();
  const hash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  try {
    await withTransaction(async (conn) => {
      await conn.query('INSERT INTO users SET ?', [
        { id, role: input.role, name: input.name, email: input.email, phone: input.phone ?? null, password_hash: hash },
      ]);
      if (input.role === 'customer') {
        await conn.query('INSERT INTO customers SET ?', [
          { id, address: input.address ?? null, lat: input.location?.lat ?? null, lng: input.location?.lng ?? null },
        ]);
        if (input.address && input.location) {
          await conn.query('INSERT INTO customer_addresses SET ?', [
            { id: randomUUID(), customer_id: id, label: 'Home', address: input.address, ...input.location },
          ]);
        }
      } else if (input.role === 'restaurant') {
        await conn.query('INSERT INTO restaurants SET ?', [
          {
            id, name: input.name, address: input.address, ...input.location, prep_minutes: input.prep_minutes,
            owner_name: input.owner_name ?? null, cuisines: input.cuisines.join(','),
          },
        ]);
      } else {
        await conn.query('INSERT INTO riders SET ?', [
          { id, vehicle_type: input.vehicle_type ?? null, vehicle_number: input.vehicle_number ?? null },
        ]);
      }
    });
  } catch (err) {
    if (isDuplicate(err)) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    throw err;
  }
  return session({ id, role: input.role, name: input.name, email: input.email, phone: input.phone ?? null });
}

export async function login(email: string, password: string, expected?: Role) {
  // Eval actors have no email, so they can never be found here.
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT id, role, name, email, phone, password_hash, is_demo FROM users WHERE email = ? AND NOT is_eval',
    [email],
  );
  const row = rows[0];
  const matches = await bcrypt.compare(password, row?.password_hash ?? unknownUserHash);
  if (!row || !matches) throw new AppError(401, 'INVALID_CREDENTIALS', 'The email or password is wrong');
  // Only after the password check, so this never reveals which emails exist.
  if (expected && row.role !== expected) {
    throw new AppError(403, 'WRONG_ROLE', `This is a ${row.role} account`, { role: row.role });
  }
  return session({ id: row.id, role: row.role, name: row.name, email: row.email, phone: row.phone }, Boolean(row.is_demo));
}

export async function getUser(id: string): Promise<User> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, role, name, email, phone FROM users WHERE id = ?', [id]);
  if (!rows[0]) throw new AppError(401, 'UNAUTHORIZED', 'This account no longer exists');
  return rows[0] as User;
}

/** A restaurant's display name is kept with its profile, so both are changed together. */
export async function updateUser(id: string, changes: z.infer<typeof updateUserSchema>): Promise<User> {
  await withTransaction(async (conn) => {
    await conn.query('UPDATE users SET ? WHERE id = ?', [changes, id]);
    if (changes.name) await conn.query('UPDATE restaurants SET name = ? WHERE id = ?', [changes.name, id]);
  });
  return getUser(id);
}

/** Creates the two admins from the environment. Existing accounts are left unchanged. */
export async function seedAdmin() {
  const admins = [
    { name: 'Admin', email: config.ADMIN_EMAIL, password: config.ADMIN_PASSWORD },
    { name: 'Admin 2', email: config.ADMIN2_EMAIL, password: config.ADMIN2_PASSWORD },
  ];
  for (const { name, email, password } of admins) {
    if (!email || !password) continue;
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    try {
      await pool.query('INSERT INTO users SET ?', [
        { id: randomUUID(), role: 'admin', name, email: email.toLowerCase(), password_hash: hash },
      ]);
      logger.info('admin account created');
    } catch (err) {
      if (!isDuplicate(err)) throw err;
    }
  }
}
