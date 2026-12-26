import { Router } from 'express';
import { z } from 'zod';
import { pool } from './db.js';
import { registry } from './openapi.js';
import { redis } from './redis.js';

const healthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  mysql: z.boolean(),
  redis: z.boolean(),
});

const jsonContent = { 'application/json': { schema: healthSchema } };
registry.registerPath({
  method: 'get',
  path: '/health',
  tags: ['System'],
  summary: 'Check the API and its dependencies',
  responses: {
    200: { description: 'Everything is reachable', content: jsonContent },
    503: { description: 'MySQL or Redis is unreachable', content: jsonContent },
  },
});

export const healthRouter = Router();

healthRouter.get('/health', async (_req, res) => {
  const [mysqlCheck, redisCheck] = await Promise.allSettled([pool.query('SELECT 1'), redis.ping()]);
  const mysql = mysqlCheck.status === 'fulfilled';
  const redisOk = redisCheck.status === 'fulfilled';
  const ok = mysql && redisOk;
  res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', mysql, redis: redisOk });
});
