import { z } from 'zod';
import { registry } from '../openapi.js';
import { locationSchema } from '../validation.js';
import { roles } from './tokens.js';

const account = {
  name: z.string().trim().min(1).max(120),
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
      prep_minutes: z.number().int().min(1).max(120).default(15),
    }),
    z.object({ role: z.literal('rider'), ...account }),
  ]),
);
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({ email: account.email, password: z.string().min(1) });

export const userSchema = registry.register(
  'User',
  z.object({
    id: z.uuid(),
    role: z.enum(roles),
    name: z.string(),
    email: z.string().nullable(),
  }),
);
export type User = z.infer<typeof userSchema>;

export const sessionSchema = z.object({ token: z.string(), user: userSchema });
