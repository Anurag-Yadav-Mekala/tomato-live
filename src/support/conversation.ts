import { z } from 'zod';
import { logger } from '../logger.js';
import { redis } from '../redis.js';
import type { Turn } from './groq.js';

const KEEP_TURNS = 4;
const KEEP_SECONDS = 30 * 60;

const conversationSchema = z.object({
  /** The order being talked about, so "it" keeps its meaning. */
  order_id: z.string().nullable(),
  turns: z.array(z.object({ question: z.string(), answer: z.string() })),
});
export type Conversation = z.infer<typeof conversationSchema>;

/** The person's id is part of the key, so nobody can open another person's conversation. */
const keyOf = (userId: string, id: string) => `support:${userId}:${id}`;

// Forgetting a conversation is better than not answering, so problems are only logged.
export async function loadConversation(userId: string, id: string): Promise<Conversation> {
  try {
    const saved = await redis.get(keyOf(userId, id));
    if (saved) return conversationSchema.parse(JSON.parse(saved));
  } catch (err) {
    logger.error({ err }, 'could not load conversation');
  }
  return { order_id: null, turns: [] };
}

export async function saveConversation(userId: string, id: string, orderId: string | null, turns: Turn[]) {
  const value: Conversation = { order_id: orderId, turns: turns.slice(-KEEP_TURNS) };
  try {
    await redis.set(keyOf(userId, id), JSON.stringify(value), 'EX', KEEP_SECONDS);
  } catch (err) {
    logger.error({ err }, 'could not save conversation');
  }
}
