import { z } from 'zod';
import type { AuthUser } from '../auth/tokens.js';
import { AppError } from '../errors.js';
import { registry } from '../openapi.js';
import { listOrders } from '../orders/queries.js';
import { orderStatuses } from '../orders/transitions.js';
import type { OrderStatus } from '../orders/transitions.js';
import { idSchema } from '../validation.js';
import { chooseTool } from './groq.js';
import { toolNames, tools } from './tools.js';
import type { ToolName } from './tools.js';

export const askSchema = z.object({
  question: z.string().trim().min(1).max(500),
  order_id: idSchema.toLowerCase().optional().meta({ description: 'Defaults to your most recent open order' }),
});

export const answerSchema = registry.register(
  'SupportAnswer',
  z.object({
    answer: z.string(),
    order_id: z.uuid().nullable(),
    status: z.enum(orderStatuses).nullable().meta({ description: 'The real order status' }),
    tool_calls: z.array(z.object({ name: z.enum(toolNames), order_id: z.uuid() })),
    facts: z.record(z.string(), z.unknown()).meta({ description: 'The data the answer was written from' }),
    source: z.enum(['ai', 'fallback']).meta({ description: 'Who chose the tool: Groq, or keyword rules' }),
  }),
);
export type SupportAnswer = z.infer<typeof answerSchema>;

const OUT_OF_SCOPE =
  'I can tell you where your order is, where the rider is, and why an order is late. Please ask me one of those.';

/** Keyword rules, used when Groq is unavailable. Null when nothing matches. */
export function matchTool(question: string): ToolName | null {
  if (/\b(why|late|delay(ed)?|slow|so long|taking|waiting|overdue|stuck)\b/i.test(question)) return 'getDelayReason';
  if (/\b(rider|driver|courier|eta|arriv\w*|how (far|long)|when)\b/i.test(question)) return 'getRiderTracking';
  if (/\b(where|status|order|food|ready|track\w*|deliver\w*|cancel\w*|refund\w*|paid|payment)\b/i.test(question)) {
    return 'getOrderStatus';
  }
  return null;
}

async function findOrderId(user: AuthUser, requested?: string): Promise<string | null> {
  if (requested) return requested; // every tool checks that it belongs to the user
  if (user.role === 'admin') throw new AppError(400, 'ORDER_REQUIRED', 'Admins must send an order_id');
  const orders = await listOrders(user, { limit: 20 });
  const open = orders.find((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED');
  return (open ?? orders[0])?.id ?? null;
}

export async function askSupport(user: AuthUser, input: z.infer<typeof askSchema>): Promise<SupportAnswer> {
  const orderId = await findOrderId(user, input.order_id);
  if (!orderId) {
    return {
      answer: 'You have not placed any orders yet.',
      order_id: null, status: null, tool_calls: [], facts: {}, source: 'fallback',
    };
  }
  // Checks access before anything is sent to Groq, and gives the true status for every reply.
  const status = await tools.getOrderStatus.run(user, orderId);
  const base = { order_id: orderId, status: status.facts.status as OrderStatus };

  const chosen = await chooseTool(input.question, orderId);
  const source = chosen ? 'ai' : 'fallback';
  const name = chosen && chosen !== 'none' ? chosen : matchTool(input.question);
  if (!name) return { ...base, answer: OUT_OF_SCOPE, tool_calls: [], facts: {}, source };

  const result = await tools[name].run(user, orderId);
  return {
    ...base,
    status: result.facts.status as OrderStatus,
    answer: result.answer,
    tool_calls: [{ name, order_id: orderId }],
    facts: result.facts,
    source,
  };
}
