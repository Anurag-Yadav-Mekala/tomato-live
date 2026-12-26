import { Router } from 'express';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { currentUser, requireAuth, verifyToken } from '../auth/tokens.js';
import { AppError } from '../errors.js';
import { registry } from '../openapi.js';
import { assertParticipant } from '../orders/queries.js';
import { idSchema, parseId } from '../validation.js';
import { loadTrackedOrder, trackingSchema } from './snapshot.js';
import { streamTracking } from './stream.js';

registry.registerPath({
  method: 'get',
  path: '/api/orders/{id}/track',
  tags: ['Tracking'],
  summary: 'Follow an order live (Server-Sent Events)',
  description:
    'Each `data:` line is the complete current state as JSON, plus `type`: `snapshot` first, then `status` or ' +
    '`location`. The stream ends after DELIVERED or CANCELLED. After a dropped connection, connect again: the first ' +
    'message is always the current state. Evaluation actors may send their token as `?token=`, because browser ' +
    'EventSource cannot set headers. Everyone else must use the Authorization header.',
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: idSchema }),
    query: z.object({ token: z.string().optional().meta({ description: 'Evaluation tokens only' }) }),
  },
  responses: {
    200: {
      description: 'An event stream',
      content: {
        'text/event-stream': {
          schema: trackingSchema.extend({ type: z.enum(['snapshot', 'status', 'location']) }),
        },
      },
    },
    401: { description: 'Missing or invalid token' },
    403: { description: 'Not your order' },
    404: { description: 'Order not found' },
  },
});

/** Tokens in URLs can end up in logs, so only short-lived test actors may use them. */
const evalQueryToken: RequestHandler = (req, _res, next) => {
  const { token } = req.query;
  if (typeof token === 'string' && !req.headers.authorization) {
    if (!verifyToken(token).isEval) {
      throw new AppError(401, 'UNAUTHORIZED', 'Send the token in the Authorization header');
    }
    req.headers.authorization = `Bearer ${token}`;
  }
  next();
};

export const trackingRouter = Router();
trackingRouter.get('/:id/track', evalQueryToken, requireAuth(), async (req, res) => {
  const id = parseId(req.params.id, 'Order');
  assertParticipant(currentUser(res), await loadTrackedOrder(id));
  await streamTracking(res, id);
});
