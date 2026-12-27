import type { RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config.js';
import { AppError } from '../errors.js';
import { limitUser } from '../rate-limit.js';

export const roles = ['customer', 'restaurant', 'rider', 'admin'] as const;
export type Role = (typeof roles)[number];

const claimsSchema = z.object({
  sub: z.uuid(),
  role: z.enum(roles),
  eval: z.boolean().optional(),
  demo: z.boolean().optional(),
});

export type AuthUser = { id: string; role: Role; isEval: boolean; isDemo?: boolean };

export function signToken(user: AuthUser): string {
  return jwt.sign({ role: user.role, ...(user.isEval ? { eval: true } : { demo: user.isDemo ?? false }) }, config.JWT_SECRET, {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn: config.JWT_TTL_SECONDS,
  });
}

export function verifyToken(token: string): AuthUser {
  try {
    const claims = claimsSchema.parse(jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] }));
    const isEval = claims.eval === true;
    // Eval tokens only work while evaluation is on, and never as an admin.
    if (isEval && (!config.EVAL_MODE || claims.role === 'admin')) throw new Error('eval token refused');
    // A login from before demo accounts were marked counts as one, which keeps it away from tests.
    return { id: claims.sub, role: claims.role, isEval, isDemo: !isEval && (claims.demo ?? true) };
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'The token is invalid or expired');
  }
}

/** Requires a valid token and, when roles are given, one of those roles. */
export function requireAuth(...allowed: Role[]): RequestHandler {
  return async (req, res, next) => {
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Send an Authorization: Bearer <token> header');
    }
    const user = verifyToken(token);
    await limitUser(res, user);
    if (allowed.length > 0 && !allowed.includes(user.role)) {
      throw new AppError(403, 'FORBIDDEN', `This action needs the role: ${allowed.join(' or ')}`);
    }
    res.locals.user = user;
    next();
  };
}

export function currentUser(res: Response): AuthUser {
  return res.locals.user as AuthUser;
}
