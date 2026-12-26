import { Router } from 'express';
import { currentUser, requireAuth } from '../auth/tokens.js';
import { documentRoute } from '../openapi.js';
import { limitSupport } from '../rate-limit.js';
import { answerSchema, askSchema, askSupport } from './service.js';

export const supportRouter = Router();

documentRoute({
  method: 'post',
  path: '/api/support/ask',
  tag: 'Support',
  summary: 'Ask about an order, such as "where is my order?" or "why is it late?"',
  description:
    'Groq chooses one read-only tool. The server runs it, checks that the order is yours and writes the answer from ' +
    'its data, so a status is never invented. If Groq is unavailable, keyword rules choose the tool instead.',
  auth: true,
  body: askSchema,
  response: answerSchema,
  errors: { 404: 'Order not found' },
});
supportRouter.post('/ask', requireAuth('customer', 'admin'), limitSupport, async (req, res) => {
  res.json(await askSupport(currentUser(res), askSchema.parse(req.body)));
});
