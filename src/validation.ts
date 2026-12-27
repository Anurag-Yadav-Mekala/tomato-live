import { z } from 'zod';
import { AppError } from './errors.js';

// Redis GEO cannot index points closer to the poles than this.
export const MAX_LATITUDE = 85.05;

export const locationSchema = z.object({
  lat: z.number().min(-MAX_LATITUDE).max(MAX_LATITUDE),
  lng: z.number().min(-180).max(180),
});
export type Location = z.infer<typeof locationSchema>;

export const idSchema = z.uuid();

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 -]{7,17}$/, 'Must be a phone number, such as +91 98765 43210');

export const cuisinesSchema = z.array(z.string().trim().regex(/^[^,]{2,30}$/, 'Must be 2 to 30 characters, without commas')).max(5);

export const vehicleTypes = ['bicycle', 'scooter', 'motorcycle'] as const;
export const vehicleNumberSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9 -]{3,18}$/, 'Must be a vehicle number, such as KA 01 AB 1234');

/** Reads an id from the path. A malformed id cannot exist, so it is a 404 like any unknown one. */
export function parseId(value: unknown, what: string): string {
  const result = idSchema.safeParse(value);
  if (!result.success) throw new AppError(404, 'NOT_FOUND', `${what} not found`);
  return result.data.toLowerCase();
}
