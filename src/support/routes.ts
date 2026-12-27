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
    'Understands English, Hindi and Hinglish, and follow-up questions when you send back `conversation_id`. The AI ' +
    'chooses read-only tools, the server runs them on your own orders, and the AI words the answer. The server checks ' +
    'that wording against the facts and uses its own sentences if anything does not match, or if the AI is unavailable.',
  auth: true,
  body: askSchema,
  response: answerSchema,
  errors: { 404: 'Order not found' },
});
supportRouter.post('/ask', requireAuth('customer', 'admin'), limitSupport, async (req, res) => {
  res.json(await askSupport(currentUser(res), askSchema.parse(req.body)));
});
