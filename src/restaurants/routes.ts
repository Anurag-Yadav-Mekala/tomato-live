import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/tokens.js';
import { AppError } from '../errors.js';
import { documentRoute } from '../openapi.js';
import { idSchema, parseId } from '../validation.js';
import {
  addMenuItem,
  createMenuItemSchema,
  getMenu,
  listRestaurants,
  menuItemSchema,
  restaurantSchema,
  updateMenuItem,
  updateMenuItemSchema,
} from './service.js';

export const restaurantRouter = Router();

const params = z.object({ id: idSchema });
const itemParams = z.object({ id: idSchema, itemId: idSchema });
const notFound = { 404: 'Not found' };

/** A restaurant may only change its own menu. */
function ownRestaurantId(value: unknown, res: Response) {
  const id = parseId(value, 'Restaurant');
  if (id !== currentUser(res).id) throw new AppError(403, 'FORBIDDEN', 'You can only change your own menu');
  return id;
}

documentRoute({
  method: 'get',
  path: '/api/restaurants',
  tag: 'Restaurants',
  summary: 'List restaurants',
  description: 'Evaluation restaurants are not listed. Their menus are still available by id.',
  response: z.object({ restaurants: z.array(restaurantSchema) }),
});
restaurantRouter.get('/', async (_req, res) => {
  res.json({ restaurants: await listRestaurants() });
});

documentRoute({
  method: 'get',
  path: '/api/restaurants/{id}/menu',
  tag: 'Restaurants',
  summary: 'Get a menu, including unavailable items',
  params,
  response: z.object({ items: z.array(menuItemSchema) }),
  errors: notFound,
});
restaurantRouter.get('/:id/menu', async (req, res) => {
  res.json({ items: await getMenu(parseId(req.params.id, 'Restaurant')) });
});

documentRoute({
  method: 'post',
  path: '/api/restaurants/{id}/menu',
  tag: 'Restaurants',
  summary: 'Add an item to your own menu',
  auth: true,
  params,
  body: createMenuItemSchema,
  status: 201,
  response: menuItemSchema,
  errors: notFound,
});
restaurantRouter.post('/:id/menu', requireAuth('restaurant'), async (req, res) => {
  const id = ownRestaurantId(req.params.id, res);
  res.status(201).json(await addMenuItem(id, createMenuItemSchema.parse(req.body)));
});

documentRoute({
  method: 'patch',
  path: '/api/restaurants/{id}/menu/{itemId}',
  tag: 'Restaurants',
  summary: 'Change an item, or hide it with is_available: false',
  auth: true,
  params: itemParams,
  body: updateMenuItemSchema,
  response: menuItemSchema,
  errors: notFound,
});
restaurantRouter.patch('/:id/menu/:itemId', requireAuth('restaurant'), async (req, res) => {
  const id = ownRestaurantId(req.params.id, res);
  const itemId = parseId(req.params.itemId, 'Menu item');
  res.json(await updateMenuItem(id, itemId, updateMenuItemSchema.parse(req.body)));
});
