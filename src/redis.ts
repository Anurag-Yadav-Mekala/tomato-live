import { Redis } from 'ioredis';
import { config } from './config.js';
import { logger } from './logger.js';

// Requests fail after a few retries instead of hanging while Redis is down.
export const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });

redis.on('error', (err: Error) => logger.error({ err: err.message }, 'redis error'));
