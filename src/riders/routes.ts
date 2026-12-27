import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { sourceQuery } from '../admin/queries.js';
import { currentUser, requireAuth } from '../auth/tokens.js';
import { acceptOffer, listOfferDetails, listOffers, rejectOffer } from '../dispatch/offers.js';
import { poolOf } from '../dispatch/pools.js';
import { AppError } from '../errors.js';
import { documentRoute } from '../openapi.js';
import { idSchema, locationSchema, parseId } from '../validation.js';
import { loadCarriedOrders, planRoute } from '../tracking/route.js';
import { getPositions, recordLocations } from './locations.js';
import {
  getRider,
  goOffline,
  listRiders,
  riderSchema,
  riderSummary,
  riderSummarySchema,
  updateRider,
  updateRiderSchema,
} from './service.js';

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
  await recordLocations([{ riderId, location: locationSchema.parse(req.body) }], poolOf(currentUser(res)));
  res.json({ online: true });
});

documentRoute({
  method: 'get',
  path: '/api/riders',
  tag: 'Riders',
  summary: 'List riders with load and presence, online ones first (admin)',
  auth: true,
  query: sourceQuery,
  response: z.object({ riders: z.array(riderSchema) }),
});
riderRouter.get('/', requireAuth('admin'), async (req, res) => {
  res.json({ riders: await listRiders(sourceQuery.parse(req.query).source) });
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

documentRoute({
  method: 'get',
  path: '/api/riders/{id}/offers',
  tag: 'Dispatch',
  summary: 'List your open offers',
  auth: true,
  params,
  response: z.object({ offers: z.array(z.object({ offer_id: idSchema, order_id: idSchema })) }),
});
riderRouter.get('/:id/offers', requireAuth('rider'), async (req, res) => {
  res.json({ offers: await listOffers(ownRiderId(req.params.id, res)) });
});

const place = z.object({ address: z.string().nullable(), location: locationSchema });
documentRoute({
  method: 'get',
  path: '/api/riders/{id}/offers/details',
  tag: 'Dispatch',
  summary: 'Your open offers with everything needed to decide',
  auth: true,
  params,
  response: z.object({
    offers: z.array(
      z.object({
        offer_id: idSchema,
        order_id: idSchema,
        expires_at: z.iso.datetime(),
        distance_m: z.number().int().meta({ description: 'From you to the restaurant, in a straight line' }),
        trip_m: z.number().int().meta({ description: 'From the restaurant to the customer, in a straight line' }),
        shared_trip: z.boolean(),
        items: z.number().int(),
        total: z.number().int(),
        pickup: place.extend({ name: z.string() }),
        delivery: place,
      }),
    ),
    server_time: z.iso.datetime().meta({ description: 'For a countdown that does not depend on the device clock' }),
  }),
});
riderRouter.get('/:id/offers/details', requireAuth('rider'), async (req, res) => {
  const offers = await listOfferDetails(ownRiderId(req.params.id, res));
  res.json({ offers, server_time: new Date().toISOString() });
});

documentRoute({
  method: 'patch',
  path: '/api/riders/{id}',
  tag: 'Riders',
  summary: 'Change your capacity or vehicle',
  auth: true,
  params,
  body: updateRiderSchema,
  response: riderSchema,
  errors: { 409: 'You hold more orders than the new capacity' },
});
riderRouter.patch('/:id', requireAuth('rider'), async (req, res) => {
  res.json(await updateRider(ownRiderId(req.params.id, res), updateRiderSchema.parse(req.body)));
});

documentRoute({
  method: 'post',
  path: '/api/riders/{id}/offline',
  tag: 'Riders',
  summary: 'Go offline now and decline any open offers',
  auth: true,
  params,
  response: riderSchema,
  errors: { 409: 'You still have deliveries' },
});
riderRouter.post('/:id/offline', requireAuth('rider'), async (req, res) => {
  res.json(await goOffline(ownRiderId(req.params.id, res)));
});

documentRoute({
  method: 'get',
  path: '/api/riders/{id}/summary',
  tag: 'Riders',
  summary: 'Your deliveries and offers of the last days',
  auth: true,
  params,
  response: riderSummarySchema,
});
riderRouter.get('/:id/summary', requireAuth('rider'), async (req, res) => {
  res.json(await riderSummary(ownRiderId(req.params.id, res)));
});

const offerParams = z.object({ id: idSchema, offerId: idSchema });
const offerErrors = { 404: 'Offer not found', 409: 'The offer has expired or was already closed' };

documentRoute({
  method: 'post',
  path: '/api/riders/{id}/offers/{offerId}/accept',
  tag: 'Dispatch',
  summary: 'Accept an offer within 30 seconds',
  description: 'Accepting the same offer again answers 200 and changes nothing.',
  auth: true,
  params: offerParams,
  response: z.object({ offer_id: idSchema, order_id: idSchema, status: z.literal('ACCEPTED') }),
  errors: offerErrors,
});
riderRouter.post('/:id/offers/:offerId/accept', requireAuth('rider'), async (req, res) => {
  const riderId = ownRiderId(req.params.id, res);
  res.json(await acceptOffer(riderId, parseId(req.params.offerId, 'Offer')));
});

documentRoute({
  method: 'post',
  path: '/api/riders/{id}/offers/{offerId}/reject',
  tag: 'Dispatch',
  summary: 'Decline an offer, so it moves to the next rider now',
  auth: true,
  params: offerParams,
  response: z.object({ offer_id: idSchema, order_id: idSchema, status: z.literal('REJECTED') }),
  errors: offerErrors,
});
riderRouter.post('/:id/offers/:offerId/reject', requireAuth('rider'), async (req, res) => {
  const riderId = ownRiderId(req.params.id, res);
  res.json(await rejectOffer(riderId, parseId(req.params.offerId, 'Offer')));
});

const stopSchema = z.object({
  type: z.enum(['pickup', 'delivery']),
  order_id: idSchema,
  location: locationSchema,
  seconds: z.number().int().meta({ description: 'Estimated travel time from now' }),
});
documentRoute({
  method: 'get',
  path: '/api/riders/{id}/route',
  tag: 'Dispatch',
  summary: 'Your next stops in the best order, for all orders you carry',
  auth: true,
  params,
  response: z.object({ stops: z.array(stopSchema) }),
});
riderRouter.get('/:id/route', requireAuth('rider'), async (req, res) => {
  const id = ownRiderId(req.params.id, res);
  const orders = await loadCarriedOrders(id);
  // Without a known position, plan from the first stop.
  const start = (await getPositions([id])).get(id)?.location ?? orders[0]?.pickup;
  res.json({ stops: start ? planRoute(start, orders) : [] });
});
