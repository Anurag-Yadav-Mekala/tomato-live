import express, { Router } from 'express';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/tokens.js';
import { AppError } from '../errors.js';
import { documentRoute } from '../openapi.js';
import { getOrder } from '../orders/queries.js';
import { idSchema, parseId } from '../validation.js';
import { sendMockPayment } from './mock-provider.js';
import { applyPayment, paymentEventSchema } from './service.js';
import { verifySignature } from './signature.js';

const paymentStatus = z.enum(['PENDING', 'PAID', 'REFUNDED']);

documentRoute({
  method: 'post',
  path: '/api/payments/webhook',
  tag: 'Payments',
  summary: 'Receive a signed payment event',
  description:
    'Signature: hex HMAC-SHA256 of `<t>.<raw body>`. Sending the same event id again answers 200 with ' +
    '`duplicate: true` and changes nothing. `amount` is in paise and must equal the order total.',
  headers: z.object({ 'X-Signature': z.string().meta({ example: 't=1767225600,v1=<64 hex characters>' }) }),
  body: paymentEventSchema,
  response: z.object({ received: z.literal(true), duplicate: z.boolean(), payment_status: paymentStatus.optional() }),
  errors: { 401: 'Forged or stale signature', 404: 'Order not found', 422: 'Wrong amount' },
});
export const webhookRouter = Router();
webhookRouter.post('/', express.raw({ type: () => true, limit: '100kb' }), async (req, res) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  verifySignature(req.get('X-Signature'), rawBody);

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'The body is not valid JSON');
  }
  // Other event types are acknowledged, so the provider does not keep resending them.
  const { type } = z.object({ type: z.string() }).parse(payload);
  if (type !== 'payment.succeeded') {
    res.json({ received: true, duplicate: false });
    return;
  }
  res.json({ received: true, ...(await applyPayment(paymentEventSchema.parse(payload))) });
});

documentRoute({
  method: 'post',
  path: '/api/payments/orders/{id}/pay',
  tag: 'Payments',
  summary: 'Pay your order through the mock provider',
  description: 'No real money moves. The provider signs an event and sends it to the webhook.',
  auth: true,
  params: z.object({ id: idSchema }),
  response: z.object({ payment_status: paymentStatus }),
  errors: { 404: 'Order not found', 409: 'Already paid or cancelled', 502: 'The webhook could not be reached' },
});
export const paymentRouter = Router();
paymentRouter.post('/orders/:id/pay', requireAuth('customer'), async (req, res) => {
  const order = await getOrder(currentUser(res), parseId(req.params.id, 'Order'));
  if (order.status !== 'PLACED' || order.payment_status !== 'PENDING') {
    throw new AppError(409, 'NOT_PAYABLE', 'This order is already paid or cancelled');
  }
  const result = await sendMockPayment(order.id, order.total);
  res.json({ payment_status: result.payment_status });
});
