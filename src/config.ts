import { z } from 'zod';

const flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

// Published in the hackathon brief, so anyone can sign events with it.
const PUBLIC_WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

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
  // Optional. When both are set, `migrate` creates this admin if it does not exist. There is no
  // other way to create one.
  ADMIN_EMAIL: z.email().optional(),
  ADMIN_PASSWORD: z.string().min(12).max(72).optional(),
  // Optional. The second admin, created the same way.
  ADMIN2_EMAIL: z.email().optional(),
  ADMIN2_PASSWORD: z.string().min(12).max(72).optional(),
  WEBHOOK_SECRET: z.string().min(16),
  WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().positive().default(300),
  // Where the mock payment provider sends its events. Defaults to this API.
  WEBHOOK_URL: z.url().optional(),
  // A rider silent for this long is offline and gets no offers.
  RIDER_OFFLINE_SECONDS: z.coerce.number().int().positive().default(60),
  OFFER_TTL_SECONDS: z.coerce.number().int().positive().default(30),
  // Search distances from the restaurant, tried in this order.
  DISPATCH_RADII_M: z
    .string()
    .default('3000,5000,10000')
    .transform((v) => v.split(',').map(Number))
    .pipe(z.array(z.number().positive()).min(1)),
  // How soon an order that found no free rider is tried again.
  DISPATCH_RETRY_SECONDS: z.coerce.number().positive().default(2),
  TRACKING_HEARTBEAT_SECONDS: z.coerce.number().positive().default(15),
  // Optional. Without a key, support questions use keyword rules instead of Groq.
  GROQ_API_KEY: z.string().optional(),
  // One model picks the tools, the other writes the reply. Each has its own free quota.
  GROQ_MODEL: z.string().default('openai/gpt-oss-20b'),
  GROQ_WRITER_MODEL: z.string().default('openai/gpt-oss-120b'),
  GROQ_URL: z.url().default('https://api.groq.com/openai/v1/chat/completions'),
  GROQ_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  // Requests per minute. See rate-limit.ts.
  IP_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(30),
  SUPPORT_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(10),
  EVAL_SUPPORT_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(30),
  EVAL_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(30_000),
  // How many proxies in front of the API may set X-Forwarded-For. 1 behind Caddy.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // Optional. A header the host always sets to the caller's address, for hosts whose number of
  // proxies varies. Railway: x-real-ip.
  CLIENT_IP_HEADER: z.string().optional(),
  // During a surge, searches also reach this far.
  SURGE_RADIUS_M: z.coerce.number().positive().default(15_000),
  // Travel estimates: straight-line distance x road factor, at an average speed.
  ROAD_FACTOR: z.coerce.number().min(1).default(1.3),
  RIDER_SPEED_KMH: z.coerce.number().positive().default(25),
  // Optional. When set, `migrate` creates demo accounts with this password.
  DEMO_PASSWORD: z.string().min(12).max(72).optional(),
  // Turns on /api/eval/* and the tokens it issues. Leave it off anywhere that is not being evaluated.
  EVAL_MODE: flag,
}).refine((env) => env.EVAL_MODE || env.WEBHOOK_SECRET !== PUBLIC_WEBHOOK_SECRET, {
  path: ['WEBHOOK_SECRET'],
  message: 'The public test secret is only allowed with EVAL_MODE=true',
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Names and reasons only: never print the values.
  throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
}

export const config = parsed.data;
