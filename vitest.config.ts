import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

if (existsSync('.env')) process.loadEnvFile('.env');

// Tests use the real MySQL and Redis from docker compose, in a separate database.
Object.assign(process.env, {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DB_NAME: 'tomato_test',
  JWT_SECRET: 'test-only-secret-that-is-long-enough',
  EVAL_MODE: 'true',
  WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
  REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6380/1',
});

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], globalSetup: 'tests/global-setup.ts' },
});
