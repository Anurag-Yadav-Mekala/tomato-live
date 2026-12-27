import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/tokens.js';
import { pool, withTransaction } from '../db.js';
import { AppError } from '../errors.js';
import { documentRoute } from '../openapi.js';
import { idSchema, locationSchema, parseId } from '../validation.js';

const MAX_ADDRESSES = 10;

const addressBody = z.object({
  label: z.string().trim().min(1).max(40),
  address: z.string().trim().min(1).max(255),
  location: locationSchema,
});
const addressSchema = addressBody.extend({ id: z.uuid() });

export const addressRouter = Router();

documentRoute({
  method: 'get',
  path: '/api/addresses',
  tag: 'Customers',
  summary: 'List your saved delivery addresses',
  auth: true,
  response: z.object({ addresses: z.array(addressSchema) }),
});
addressRouter.get('/', requireAuth('customer'), async (_req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT * FROM customer_addresses WHERE customer_id = ? ORDER BY created_at, id',
    [currentUser(res).id],
  );
  res.json({
    addresses: rows.map((r) => ({ id: r.id, label: r.label, address: r.address, location: { lat: r.lat, lng: r.lng } })),
  });
});

documentRoute({
  method: 'post',
  path: '/api/addresses',
  tag: 'Customers',
  summary: 'Save a delivery address',
  auth: true,
  body: addressBody,
  status: 201,
  response: addressSchema,
  errors: { 409: `At most ${MAX_ADDRESSES} addresses` },
});
addressRouter.post('/', requireAuth('customer'), async (req, res) => {
  const customerId = currentUser(res).id;
  const { label, address, location } = addressBody.parse(req.body);
  const id = randomUUID();
  await withTransaction(async (conn) => {
    // The lock makes two requests at the same time count one after the other.
    const [customers] = await conn.query<RowDataPacket[]>('SELECT lat FROM customers WHERE id = ? FOR UPDATE', [customerId]);
    if (!customers[0]) throw new AppError(401, 'UNAUTHORIZED', 'This account no longer exists');
    const [count] = await conn.query<RowDataPacket[]>(
      'SELECT COUNT(*) AS n FROM customer_addresses WHERE customer_id = ?',
      [customerId],
    );
    if (count[0]!.n >= MAX_ADDRESSES) throw new AppError(409, 'TOO_MANY_ADDRESSES', `You can save at most ${MAX_ADDRESSES} addresses`);
    await conn.query('INSERT INTO customer_addresses SET ?', [{ id, customer_id: customerId, label, address, ...location }]);
    // Orders sent without an address use this one.
    if (customers[0].lat === null) {
      await conn.query('UPDATE customers SET address = ?, lat = ?, lng = ? WHERE id = ?', [address, location.lat, location.lng, customerId]);
    }
  });
  res.status(201).json({ id, label, address, location });
});

documentRoute({
  method: 'delete',
  path: '/api/addresses/{id}',
  tag: 'Customers',
  summary: 'Remove a saved address',
  auth: true,
  params: z.object({ id: idSchema }),
  response: z.object({ removed: z.literal(true) }),
  errors: { 404: 'Address not found' },
});
addressRouter.delete('/:id', requireAuth('customer'), async (req, res) => {
  const [result] = await pool.query<ResultSetHeader>('DELETE FROM customer_addresses WHERE id = ? AND customer_id = ?', [
    parseId(req.params.id, 'Address'),
    currentUser(res).id,
  ]);
  if (result.affectedRows === 0) throw new AppError(404, 'NOT_FOUND', 'Address not found');
  res.json({ removed: true });
});
