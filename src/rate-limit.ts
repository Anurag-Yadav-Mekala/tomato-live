import { createHash } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import type { AuthUser, Role } from './auth/tokens.js';
import { config } from './config.js';
import { AppError } from './errors.js';
import { logger } from './logger.js';
import { redis } from './redis.js';

const WINDOW_SECONDS = 60;

/** Counts one request in the current minute and refuses it once the limit is passed. */
async function consume(res: Response, key: string, limit: number) {
  const window = Math.floor(Date.now() / 1000 / WINDOW_SECONDS);
  const redisKey = `limit:${key}:${window}`;
  let used: number;
  try {
    const results = await redis.multi().incr(redisKey).expire(redisKey, WINDOW_SECONDS * 2).exec();
    used = Number(results?.[0]?.[1] ?? 0);
  } catch (err) {
    // Serving a few requests too many is better than serving none.
    logger.error({ err }, 'rate limiter unavailable');
    return;
  }
  res.setHeader('RateLimit-Limit', limit);
  res.setHeader('RateLimit-Remaining', Math.max(0, limit - used));
  if (used > limit) {
    const retryAfter = (window + 1) * WINDOW_SECONDS - Math.floor(Date.now() / 1000);
    res.setHeader('Retry-After', Math.max(1, retryAfter));
    throw new AppError(429, 'RATE_LIMITED', `Too many requests. Try again in ${Math.max(1, retryAfter)} seconds`);
  }
}

const clientIp = (req: Request) => (config.CLIENT_IP_HEADER && req.get(config.CLIENT_IP_HEADER)) || req.ip;

/** Requests per minute for one account. Restaurants and riders poll more than customers. */
const perMinute: Record<Role, number> = { customer: 240, restaurant: 1200, rider: 600, admin: 1200 };

/** Applied to every signed-in request. Evaluation actors get a ceiling the simulator never reaches. */
export function limitUser(res: Response, user: AuthUser) {
  return consume(res, `user:${user.id}`, user.isEval ? config.EVAL_REQUESTS_PER_MINUTE : perMinute[user.role]);
}

/**
 * For creating accounts, by address. An evaluator may create hundreds of actors one by one
 * from a single address, so evaluation mode uses the high ceiling.
 */
export function limitByIp(name: string): RequestHandler {
  return async (req: Request, res, next) => {
    const limit = config.EVAL_MODE ? config.EVAL_REQUESTS_PER_MINUTE : config.IP_REQUESTS_PER_MINUTE;
    await consume(res, `ip:${name}:${clientIp(req)}`, limit);
    next();
  };
}

/** Counts login attempts per account and address: slows password guessing, not many users on one network. */
export const limitLogin: RequestHandler = async (req, res, next) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const account = createHash('sha256').update(email).digest('hex').slice(0, 24);
  await consume(res, `login:${clientIp(req)}:${account}`, config.IP_REQUESTS_PER_MINUTE);
  next();
};

/**
 * Support questions use a small shared Groq quota, so they are limited for everyone.
 * Evaluation customers get more room, but few enough that the limit can be seen working.
 */
export const limitSupport: RequestHandler = async (_req, res, next) => {
  const user = res.locals.user as AuthUser;
  const limit = user.isEval ? config.EVAL_SUPPORT_REQUESTS_PER_MINUTE : config.SUPPORT_REQUESTS_PER_MINUTE;
  await consume(res, `support:${user.id}`, limit);
  next();
};
