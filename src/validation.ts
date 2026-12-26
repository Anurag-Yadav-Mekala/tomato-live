import { z } from 'zod';
import { AppError } from './errors.js';

export const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type Location = z.infer<typeof locationSchema>;

export const idSchema = z.uuid();

/** Reads an id from the path. A malformed id cannot exist, so it is a 404 like any unknown one. */
export function parseId(value: unknown, what: string): string {
  const result = idSchema.safeParse(value);
  if (!result.success) throw new AppError(404, 'NOT_FOUND', `${what} not found`);
  return result.data.toLowerCase();
}
