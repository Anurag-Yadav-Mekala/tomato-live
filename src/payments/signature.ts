import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { AppError } from '../errors.js';

function digest(timestamp: string, rawBody: Buffer): Buffer {
  return createHmac('sha256', config.WEBHOOK_SECRET).update(`${timestamp}.`).update(rawBody).digest();
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

export function signPayload(rawBody: Buffer): string {
  const timestamp = String(nowSeconds());
  return `t=${timestamp},v1=${digest(timestamp, rawBody).toString('hex')}`;
}

/** Throws unless the header is a fresh, valid signature of exactly these bytes. */
export function verifySignature(header: string | undefined, rawBody: Buffer) {
  const match = /^t=(\d{1,12}),\s*v1=([0-9a-f]{64})$/i.exec(header?.trim() ?? '');
  if (!match) throw new AppError(401, 'INVALID_SIGNATURE', 'The X-Signature header is missing or malformed');
  const [, timestamp, signature] = match as unknown as [string, string, string];
  if (!timingSafeEqual(digest(timestamp, rawBody), Buffer.from(signature, 'hex'))) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'The signature does not match');
  }
  if (Math.abs(nowSeconds() - Number(timestamp)) > config.WEBHOOK_TOLERANCE_SECONDS) {
    throw new AppError(401, 'STALE_SIGNATURE', 'The signature timestamp is too old or too far ahead');
  }
}
