import { z } from 'zod';
import { registry } from '../openapi.js';
import { idSchema, locationSchema } from '../validation.js';
import { orderStatuses } from './transitions.js';

const id = idSchema.toLowerCase();

export const createOrderSchema = registry.register(
  'CreateOrderRequest',
  z.object({
    restaurant_id: id,
    items: z
      .array(z.object({ menu_item_id: id, quantity: z.number().int().min(1).max(50).default(1) }))
      .min(1)
      .max(50)
      .optional()
      .meta({ description: 'Required. Only evaluation customers may leave it out, to get one of the first menu item.' }),
    delivery: z
      .object({ address: z.string().trim().min(1).max(255).optional(), location: locationSchema })
      .optional()
      .meta({ description: "Defaults to the customer's saved address." }),
    note: z.string().trim().min(1).max(255).optional().meta({ description: 'Instructions for the restaurant and rider' }),
  }),
);
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const idempotencyKeySchema = z
  .string()
  .trim()
  .regex(/^[\x21-\x7e]{1,255}$/, 'Must be 1 to 255 visible ASCII characters');

export const changeStatusSchema = z.object({
  status: z.enum(orderStatuses),
  reason: z.string().trim().min(1).max(255).optional(),
});

export const listOrdersQuery = z.object({
  status: z.enum(orderStatuses).optional(),
  scope: z.enum(['active', 'past']).optional().meta({ description: 'Unfinished or finished orders' }),
  before: z.iso.datetime().optional().meta({ description: 'Only orders created before this time, to load the next page' }),
  source: z.enum(['live', 'test']).optional().meta({ description: 'Leave evaluation orders out, or show only them' }),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const timestamp = z.iso.datetime();

const contact = z.object({ name: z.string(), phone: z.string().nullable().meta({ description: 'Only while the order is active' }) });

export const orderSummarySchema = registry.register(
  'OrderSummary',
  z.object({
    id: z.uuid(),
    status: z.enum(orderStatuses),
    total: z.number().int().meta({ description: 'Integer paise' }),
    payment_status: z.enum(['PENDING', 'PAID', 'REFUNDED']),
    dispatch_status: z.enum(['NONE', 'SEARCHING', 'OFFERED', 'ASSIGNED']),
    customer_id: z.uuid(),
    restaurant_id: z.uuid(),
    rider_id: z.uuid().nullable(),
    items: z.array(
      z.object({
        menu_item_id: z.uuid(),
        name: z.string(),
        unit_price: z.number().int(),
        quantity: z.number().int(),
      }),
    ),
    pickup: z.object({ name: z.string(), address: z.string(), location: locationSchema }),
    delivery: z.object({ address: z.string().nullable(), location: locationSchema }),
    note: z.string().nullable(),
    customer: contact,
    restaurant: contact,
    rider: contact.extend({ vehicle_type: z.string().nullable(), vehicle_number: z.string().nullable() }).nullable(),
    version: z.number().int().meta({ description: 'Goes up on every change' }),
    promised_at: timestamp.meta({ description: 'The order is late after this time' }),
    accepted_at: timestamp.nullable(),
    ready_at: timestamp.nullable(),
    created_at: timestamp,
    updated_at: timestamp,
  }),
);
export type OrderSummary = z.infer<typeof orderSummarySchema>;

export const orderSchema = registry.register(
  'Order',
  orderSummarySchema.extend({
    history: z.array(
      z.object({
        from: z.string().nullable(),
        to: z.string(),
        by: z.string(),
        reason: z.string().nullable(),
        at: timestamp,
      }),
    ),
  }),
);
export type Order = z.infer<typeof orderSchema>;
