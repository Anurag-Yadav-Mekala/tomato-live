import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/tokens.js';
import { AppError } from '../errors.js';
import { documentRoute } from '../openapi.js';
import { idSchema, parseId } from '../validation.js';
import { photos } from './photos.js';
import {
  addMenuItem,
  createMenuItemSchema,
  getMenu,
  getProfile,
  getRestaurant,
  listRestaurants,
  listRestaurantsQuery,
  menuItemSchema,
  profileSchema,
  removeMenuItem,
  restaurantSchema,
  restaurantSummary,
  summarySchema,
  updateMenuItem,
  updateMenuItemSchema,
  updateProfile,
  updateProfileSchema,
} from './service.js';

export const restaurantRouter = Router();

const params = z.object({ id: idSchema });
const itemParams = z.object({ id: idSchema, itemId: idSchema });
const notFound = { 404: 'Not found' };

/** A restaurant may only see and change its own details. */
function ownRestaurantId(value: unknown, res: Response) {
  const id = parseId(value, 'Restaurant');
  if (id !== currentUser(res).id) throw new AppError(403, 'FORBIDDEN', 'You can only do this for your own restaurant');
  return id;
}

documentRoute({
  method: 'get',
  path: '/api/restaurants',
  tag: 'Restaurants',
  summary: 'List and search restaurants, open ones first',
  description: 'Evaluation restaurants are not listed. Their menus are still available by id.',
  query: listRestaurantsQuery,
  response: z.object({ restaurants: z.array(restaurantSchema) }),
});
restaurantRouter.get('/', async (req, res) => {
  res.json({ restaurants: await listRestaurants(listRestaurantsQuery.parse(req.query)) });
});

documentRoute({
  method: 'get',
  path: '/api/restaurants/photos',
  tag: 'Restaurants',
  summary: 'Photo names a restaurant can use, each at /food/{name}.jpg',
  response: z.object({ photos: z.array(z.string()) }),
});
restaurantRouter.get('/photos', (_req, res) => {
  res.json({ photos });
});

documentRoute({
  method: 'get',
  path: '/api/restaurants/{id}',
  tag: 'Restaurants',
  summary: 'Get one restaurant',
  params,
  response: restaurantSchema,
  errors: notFound,
});
restaurantRouter.get('/:id', async (req, res) => {
  res.json(await getRestaurant(parseId(req.params.id, 'Restaurant')));
});

documentRoute({
  method: 'patch',
  path: '/api/restaurants/{id}',
  tag: 'Restaurants',
  summary: 'Change your profile, or open and close',
  auth: true,
  params,
  body: updateProfileSchema,
  response: profileSchema,
});
restaurantRouter.patch('/:id', requireAuth('restaurant'), async (req, res) => {
  res.json(await updateProfile(ownRestaurantId(req.params.id, res), updateProfileSchema.parse(req.body)));
});

documentRoute({
  method: 'get',
  path: '/api/restaurants/{id}/profile',
  tag: 'Restaurants',
  summary: 'Get your own profile, with contact details',
  auth: true,
  params,
  response: profileSchema,
});
restaurantRouter.get('/:id/profile', requireAuth('restaurant'), async (req, res) => {
  res.json(await getProfile(ownRestaurantId(req.params.id, res)));
});

documentRoute({
  method: 'get',
  path: '/api/restaurants/{id}/summary',
  tag: 'Restaurants',
  summary: 'Your orders, sales and best sellers of the last 24 hours',
  auth: true,
  params,
  response: summarySchema,
});
restaurantRouter.get('/:id/summary', requireAuth('restaurant'), async (req, res) => {
  res.json(await restaurantSummary(ownRestaurantId(req.params.id, res)));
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

documentRoute({
  method: 'delete',
  path: '/api/restaurants/{id}/menu/{itemId}',
  tag: 'Restaurants',
  summary: 'Remove an item from your own menu',
  auth: true,
  params: itemParams,
  response: z.object({ removed: z.literal(true) }),
  errors: notFound,
});
restaurantRouter.delete('/:id/menu/:itemId', requireAuth('restaurant'), async (req, res) => {
  const id = ownRestaurantId(req.params.id, res);
  await removeMenuItem(id, parseId(req.params.itemId, 'Menu item'));
  res.json({ removed: true });
});
