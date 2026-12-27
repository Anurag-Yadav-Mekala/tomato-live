import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { addressRouter } from './account/addresses.js';
import { adminRouter } from './admin/routes.js';
import { authRouter } from './auth/routes.js';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './errors.js';
import { evalRouter } from './eval/routes.js';
import { healthRouter } from './health.js';
import { measure } from './metrics.js';
import { notificationRouter } from './notifications/routes.js';
import { buildOpenApiDocument } from './openapi.js';
import { orderRouter } from './orders/routes.js';
import { paymentRouter, webhookRouter } from './payments/routes.js';
import { restaurantRouter } from './restaurants/routes.js';
import { riderRouter } from './riders/routes.js';
import { supportRouter } from './support/routes.js';
import { trackingRouter } from './tracking/routes.js';

/** The page names the current asset files, so browsers must always check for a newer one. */
function noCacheForPages(res: ServerResponse, path: string) {
  if (path.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
}

/** Limits what browsers allow other sites to do with these pages. */
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  ...(config.NODE_ENV === 'production' && { 'Strict-Transport-Security': 'max-age=31536000' }),
};

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader('X-Request-Id', res.locals.requestId);
    res.set(securityHeaders);
    next();
  });
  app.use(measure);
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
  app.use('/api/addresses', addressRouter);
  app.use('/api/notifications', notificationRouter);
  app.use('/api/support', supportRouter);
  app.use('/api/admin', adminRouter);
  if (config.EVAL_MODE) app.use('/api/eval', evalRouter());

  const document = buildOpenApiDocument();
  app.get('/docs/openapi.json', (_req, res) => {
    res.json(document);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(document));

  // The web app, when it has been built. The API works the same without it.
  const web = fileURLToPath(new URL('../web/dist', import.meta.url));
  app.use('/assets', express.static(`${web}/assets`, { immutable: true, maxAge: '1y' })); // names contain a hash
  app.use(express.static(web, { maxAge: '1h', setHeaders: noCacheForPages }));
  // Pages such as /partner/login are drawn in the browser, so they all get the same file.
  app.get(/^\/(?!api\/|docs|health|assets\/|food\/)[^.]*$/, (req, res, next) => {
    if (!req.accepts('html') || !existsSync(`${web}/index.html`)) return next();
    res.sendFile('index.html', { root: web, headers: { 'Cache-Control': 'no-cache' } });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
