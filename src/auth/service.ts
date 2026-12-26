import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { RowDataPacket } from 'mysql2/promise';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';
import type { RegisterInput, User } from './schemas.js';
import { signToken } from './tokens.js';

const BCRYPT_ROUNDS = 10;
// Compared when the email is unknown, so both cases take the same time.
const unknownUserHash = bcrypt.hashSync(randomUUID(), BCRYPT_ROUNDS);

function isDuplicate(err: unknown) {
  return (err as { code?: string }).code === 'ER_DUP_ENTRY';
}

function session(user: User) {
  return { token: signToken({ id: user.id, role: user.role, isEval: false }), user };
}

export async function register(input: RegisterInput) {
  const id = randomUUID();
  const hash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  try {
    await withTransaction(async (conn) => {
      await conn.query('INSERT INTO users SET ?', [
        { id, role: input.role, name: input.name, email: input.email, password_hash: hash },
      ]);
      if (input.role === 'customer') {
        await conn.query('INSERT INTO customers SET ?', [
          { id, address: input.address ?? null, lat: input.location?.lat ?? null, lng: input.location?.lng ?? null },
        ]);
      } else if (input.role === 'restaurant') {
        await conn.query('INSERT INTO restaurants SET ?', [
          { id, name: input.name, address: input.address, ...input.location, prep_minutes: input.prep_minutes },
        ]);
      } else {
        await conn.query('INSERT INTO riders SET ?', [{ id }]);
      }
    });
  } catch (err) {
    if (isDuplicate(err)) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    throw err;
  }
  return session({ id, role: input.role, name: input.name, email: input.email });
}

export async function login(email: string, password: string) {
  // Eval actors have no email, so they can never be found here.
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT id, role, name, email, password_hash FROM users WHERE email = ? AND NOT is_eval',
    [email],
  );
  const row = rows[0];
  const matches = await bcrypt.compare(password, row?.password_hash ?? unknownUserHash);
  if (!row || !matches) throw new AppError(401, 'INVALID_CREDENTIALS', 'The email or password is wrong');
  return session({ id: row.id, role: row.role, name: row.name, email: row.email });
}

export async function getUser(id: string): Promise<User> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, role, name, email FROM users WHERE id = ?', [id]);
  if (!rows[0]) throw new AppError(401, 'UNAUTHORIZED', 'This account no longer exists');
  return rows[0] as User;
}

/** Creates the admin from the environment. An existing account is left unchanged. */
export async function seedAdmin() {
  if (!config.ADMIN_EMAIL || !config.ADMIN_PASSWORD) return;
  const hash = await bcrypt.hash(config.ADMIN_PASSWORD, BCRYPT_ROUNDS);
  try {
    await pool.query('INSERT INTO users SET ?', [
      { id: randomUUID(), role: 'admin', name: 'Admin', email: config.ADMIN_EMAIL.toLowerCase(), password_hash: hash },
    ]);
    logger.info('admin account created');
  } catch (err) {
    if (!isDuplicate(err)) throw err;
  }
}
