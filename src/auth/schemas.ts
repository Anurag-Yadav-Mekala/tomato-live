import { z } from 'zod';
import { registry } from '../openapi.js';
import { cuisinesSchema, locationSchema, phoneSchema, vehicleNumberSchema, vehicleTypes } from '../validation.js';
import { roles } from './tokens.js';

const account = {
  name: z.string().trim().min(1).max(120),
  phone: phoneSchema.optional(),
  email: z.email().max(190).toLowerCase(),
  // bcrypt ignores everything after 72 bytes, so longer passwords are refused.
  password: z
    .string()
    .min(8)
    .refine((p) => Buffer.byteLength(p) <= 72, 'Must be at most 72 bytes'),
};

const address = z.string().trim().min(1).max(255);

export const registerSchema = registry.register(
  'RegisterRequest',
  z.discriminatedUnion('role', [
    z.object({
      role: z.literal('customer'),
      ...account,
      address: address.optional(),
      location: locationSchema.optional(),
    }),
    z.object({
      role: z.literal('restaurant'),
      ...account,
      address,
      location: locationSchema,
      owner_name: z.string().trim().min(1).max(120).optional(),
      cuisines: cuisinesSchema.default([]),
      prep_minutes: z.number().int().min(1).max(120).default(15),
    }),
    z.object({
      role: z.literal('rider'),
      ...account,
      vehicle_type: z.enum(vehicleTypes).optional(),
      vehicle_number: vehicleNumberSchema.optional(),
    }),
  ]),
);
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: account.email,
  password: z.string().min(1),
  role: z.enum(roles).optional().meta({ description: 'The sign-in page used. An account with another role is refused.' }),
});

export const updateUserSchema = z
  .object({ name: account.name, phone: phoneSchema })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const userSchema = registry.register(
  'User',
  z.object({
    id: z.uuid(),
    role: z.enum(roles),
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
  }),
);
export type User = z.infer<typeof userSchema>;

export const sessionSchema = z.object({ token: z.string(), user: userSchema });
