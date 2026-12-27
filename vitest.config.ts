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
  IP_REQUESTS_PER_MINUTE: '100000',
  EVAL_SUPPORT_REQUESTS_PER_MINUTE: '1000',
  GROQ_API_KEY: '', // tests never call the real service
  WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
  REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6380/1',
});

const dispatchTests = 'tests/dispatch*.test.ts';

export default defineConfig({
  test: {
    globalSetup: 'tests/global-setup.ts',
    projects: [
      {
        extends: true,
        test: {
          name: 'api',
          include: ['tests/**/*.test.ts'],
          exclude: [dispatchTests],
          sequence: { groupOrder: 0 },
        },
      },
      {
        // Dispatch acts on every order in the database, so these run afterwards, one at a time.
        extends: true,
        test: { name: 'dispatch', include: [dispatchTests], fileParallelism: false, sequence: { groupOrder: 1 } },
      },
    ],
  },
});
