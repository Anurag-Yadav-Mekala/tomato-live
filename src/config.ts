import { z } from 'zod';

const flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  LOG_LEVEL: z.string().default('info'),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().default(3307),
  DB_USER: z.string().default('tomato'),
  DB_PASSWORD: z.string().min(1),
  DB_NAME: z.string().default('tomato'),
  DB_POOL_SIZE: z.coerce.number().int().positive().default(20),
  REDIS_URL: z.string().default('redis://127.0.0.1:6380/0'),
  JWT_SECRET: z.string().min(32),
  JWT_TTL_SECONDS: z.coerce.number().int().positive().default(86_400),
  // Optional. When both are set, `migrate` creates this admin if it does not exist.
  ADMIN_EMAIL: z.email().optional(),
  ADMIN_PASSWORD: z.string().min(12).max(72).optional(),
  // Travel estimates: straight-line distance x road factor, at an average speed.
  ROAD_FACTOR: z.coerce.number().min(1).default(1.3),
  RIDER_SPEED_KMH: z.coerce.number().positive().default(25),
  // Turns on /api/eval/* and the tokens it issues. Leave it off anywhere that is not being evaluated.
  EVAL_MODE: flag,
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Names and reasons only: never print the values.
  throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
}

export const config = parsed.data;
