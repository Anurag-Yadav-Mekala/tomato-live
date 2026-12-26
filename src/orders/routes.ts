import { Router } from 'express';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/tokens.js';
import { AppError } from '../errors.js';
import { documentRoute } from '../openapi.js';
import { idSchema, parseId } from '../validation.js';
import { createOrder } from './create.js';
import { getOrder, listOrders } from './queries.js';
import {
  changeStatusSchema,
  createOrderSchema,
  idempotencyKeySchema,
  listOrdersQuery,
  orderSchema,
  orderSummarySchema,
} from './schemas.js';
import { changeStatus } from './status.js';

export const orderRouter = Router();

const params = z.object({ id: idSchema });

documentRoute({
  method: 'post',
  path: '/api/orders',
  tag: 'Orders',
  summary: 'Place an order',
  description:
    'Repeating the same key and body returns the original order with `Idempotent-Replayed: true`. ' +
    'Reusing a key with a different body is a 409.',
  auth: true,
  headers: z.object({ 'Idempotency-Key': idempotencyKeySchema }),
  body: createOrderSchema,
  status: 201,
  response: orderSchema,
  errors: { 404: 'Restaurant not found', 409: 'Key reused with a different body, or item unavailable' },
});
orderRouter.post('/', requireAuth('customer'), async (req, res) => {
  const key = req.get('Idempotency-Key');
  if (!key) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header');
  const parsedKey = idempotencyKeySchema.safeParse(key);
  if (!parsedKey.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'The Idempotency-Key must be 1 to 255 visible ASCII characters');
  }
  const input = createOrderSchema.parse(req.body);
  const { order, replayed } = await createOrder(currentUser(res), parsedKey.data, input);
  if (replayed) res.setHeader('Idempotent-Replayed', 'true');
  res.status(201).json(order);
});

documentRoute({
  method: 'get',
  path: '/api/orders',
  tag: 'Orders',
  summary: 'List your orders, newest first',
  description: 'Customers, restaurants and riders see their own orders. Admins see all.',
  auth: true,
  query: listOrdersQuery,
  response: z.object({ orders: z.array(orderSummarySchema) }),
});
orderRouter.get('/', requireAuth(), async (req, res) => {
  res.json({ orders: await listOrders(currentUser(res), listOrdersQuery.parse(req.query)) });
});

documentRoute({
  method: 'get',
  path: '/api/orders/{id}',
  tag: 'Orders',
  summary: 'Get an order with its status history',
  auth: true,
  params,
  response: orderSchema,
  errors: { 404: 'Order not found' },
});
orderRouter.get('/:id', requireAuth(), async (req, res) => {
  res.json(await getOrder(currentUser(res), parseId(req.params.id, 'Order')));
});

documentRoute({
  method: 'post',
  path: '/api/orders/{id}/status',
  tag: 'Orders',
  summary: 'Move an order to its next status, or cancel it',
  description:
    'PLACED → ACCEPTED → READY by the restaurant, → PICKED_UP → DELIVERED by the assigned rider. ' +
    'Customers can cancel before READY, restaurants before pickup. Admins can do any legal move.',
  auth: true,
  params,
  body: changeStatusSchema,
  response: orderSchema,
  errors: { 404: 'Order not found', 409: 'Illegal move, unpaid order or no rider assigned' },
});
orderRouter.post('/:id/status', requireAuth(), async (req, res) => {
  const id = parseId(req.params.id, 'Order');
  const { status, reason } = changeStatusSchema.parse(req.body);
  res.json(await changeStatus(currentUser(res), id, status, reason));
});
