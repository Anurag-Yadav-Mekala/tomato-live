import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/tokens.js';
import { AppError } from '../errors.js';
import { documentRoute } from '../openapi.js';
import { idSchema, locationSchema, parseId } from '../validation.js';
import { recordLocations } from './locations.js';
import { getRider, listRiders, riderSchema } from './service.js';

export const riderRouter = Router();

const params = z.object({ id: idSchema });

/** A rider may only act as themselves. */
function ownRiderId(value: unknown, res: Response) {
  const id = parseId(value, 'Rider');
  if (id !== currentUser(res).id) throw new AppError(403, 'FORBIDDEN', 'You can only act as yourself');
  return id;
}

documentRoute({
  method: 'post',
  path: '/api/riders/{id}/location',
  tag: 'Riders',
  summary: 'Send your current location',
  description: 'Send this every 5 seconds. A rider silent for 60 seconds goes offline and gets no offers.',
  auth: true,
  params,
  body: locationSchema,
  response: z.object({ online: z.literal(true) }),
});
// No MySQL here: the token already proves who the rider is, and this is the busiest route.
riderRouter.post('/:id/location', requireAuth('rider'), async (req, res) => {
  const riderId = ownRiderId(req.params.id, res);
  await recordLocations([{ riderId, location: locationSchema.parse(req.body) }]);
  res.json({ online: true });
});

documentRoute({
  method: 'get',
  path: '/api/riders',
  tag: 'Riders',
  summary: 'List the newest riders with load and presence (admin)',
  auth: true,
  response: z.object({ riders: z.array(riderSchema) }),
});
riderRouter.get('/', requireAuth('admin'), async (_req, res) => {
  res.json({ riders: await listRiders() });
});

documentRoute({
  method: 'get',
  path: '/api/riders/{id}',
  tag: 'Riders',
  summary: 'Get your own load and presence',
  description: 'Admins can read any rider.',
  auth: true,
  params,
  response: riderSchema,
  errors: { 404: 'Rider not found' },
});
riderRouter.get('/:id', requireAuth('rider', 'admin'), async (req, res) => {
  const id = currentUser(res).role === 'admin' ? parseId(req.params.id, 'Rider') : ownRiderId(req.params.id, res);
  res.json(await getRider(id));
});
