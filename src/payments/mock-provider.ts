import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';
import type { PaymentEvent, PaymentResult } from './service.js';
import { signPayload } from './signature.js';

/** Plays the payment provider: charges nothing, then sends a signed event over HTTP. */
export async function sendMockPayment(orderId: string, amount: number): Promise<PaymentResult> {
  const event: PaymentEvent = {
    id: `evt_${randomUUID()}`,
    type: 'payment.succeeded',
    data: { order_id: orderId, amount },
  };
  const body = Buffer.from(JSON.stringify(event));
  const url = config.WEBHOOK_URL ?? `http://127.0.0.1:${config.PORT}/api/payments/webhook`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Signature': signPayload(body) },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`webhook answered ${response.status}`);
    return (await response.json()) as PaymentResult;
  } catch (err) {
    logger.error({ err, order_id: orderId }, 'mock payment failed');
    throw new AppError(502, 'PAYMENT_FAILED', 'The mock payment provider could not deliver the payment');
  }
}
