import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { adminRouter } from './admin/routes.js';
import { authRouter } from './auth/routes.js';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './errors.js';
import { evalRouter } from './eval/routes.js';
import { healthRouter } from './health.js';
import { buildOpenApiDocument } from './openapi.js';
import { orderRouter } from './orders/routes.js';
import { paymentRouter, webhookRouter } from './payments/routes.js';
import { restaurantRouter } from './restaurants/routes.js';
import { riderRouter } from './riders/routes.js';
import { supportRouter } from './support/routes.js';
import { trackingRouter } from './tracking/routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader('X-Request-Id', res.locals.requestId);
    next();
  });
  // Before the JSON parser, because signatures cover the exact bytes received.
  app.use('/api/payments/webhook', webhookRouter);
  app.use(express.json({ limit: '100kb' }));

  app.use(healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/restaurants', restaurantRouter);
  app.use('/api/orders', orderRouter);
  app.use('/api/orders', trackingRouter);
  app.use('/api/payments', paymentRouter);
  app.use('/api/riders', riderRouter);
  app.use('/api/support', supportRouter);
  app.use('/api/admin', adminRouter);
  if (config.EVAL_MODE) app.use('/api/eval', evalRouter());

  const document = buildOpenApiDocument();
  app.get('/docs/openapi.json', (_req, res) => {
    res.json(document);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(document));

  // The web app, when it has been built. The API works the same without it.
  app.use(express.static(fileURLToPath(new URL('../web/dist', import.meta.url))));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
