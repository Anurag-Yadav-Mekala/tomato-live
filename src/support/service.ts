import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuthUser } from '../auth/tokens.js';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';
import { registry } from '../openapi.js';
import { listOrders } from '../orders/queries.js';
import type { OrderSummary } from '../orders/schemas.js';
import { orderStatuses } from '../orders/transitions.js';
import type { OrderStatus } from '../orders/transitions.js';
import { idSchema } from '../validation.js';
import { findProblem } from './check.js';
import { loadConversation, saveConversation } from './conversation.js';
import { asksForPrevious, matchTools } from './fallback.js';
import { planLookups, writeReply } from './groq.js';
import type { Lookup, SmallTalk } from './groq.js';
import { languageOf } from './language.js';
import type { Language } from './language.js';
import { describeStatus, loadView, toolNames, tools, truthOf } from './tools.js';
import type { OrderView } from './tools.js';

export const askSchema = z.object({
  question: z.string().trim().min(1).max(500),
  order_id: idSchema.toLowerCase().optional().meta({ description: 'Defaults to the order being talked about, or your open order' }),
  conversation_id: idSchema.toLowerCase().optional().meta({ description: 'From the last answer, to ask a follow-up question. Kept for 30 minutes' }),
});

export const answerSchema = registry.register(
  'SupportAnswer',
  z.object({
    answer: z.string(),
    order_id: z.uuid().nullable(),
    status: z.enum(orderStatuses).nullable().meta({ description: 'The real order status' }),
    tool_calls: z.array(z.object({ name: z.enum(toolNames), order_id: z.uuid() })),
    facts: z.record(z.string(), z.unknown()).meta({ description: 'The data the answer was written from' }),
    source: z.enum(['ai', 'fallback']).meta({ description: 'Who understood the question: Groq, or keyword rules' }),
    written_by: z.enum(['ai', 'server']).meta({ description: "'ai' wording is shown only after it was checked against the facts" }),
    conversation_id: z.uuid(),
    options: z
      .array(z.object({ order_id: z.uuid(), label: z.string(), status: z.enum(orderStatuses) }))
      .meta({ description: 'Not empty when you have several open orders and need to choose one. `order_id` is then the newest' }),
    suggestions: z.array(z.string()).meta({ description: 'Questions that fit the order right now' }),
  }),
);
export type SupportAnswer = z.infer<typeof answerSchema>;
type Reply = Omit<SupportAnswer, 'conversation_id'>;

const SCOPE: Record<Language, string> = {
  english: 'I can help with your Tomato Live orders: where they are, when they arrive, delays, payments and cancelling. What would you like to know?',
  hinglish: 'Main aapke Tomato Live orders mein madad kar sakta hoon: order kahan hai, kab aayega, payment aur cancellation. Aap kya jaanna chahte hain?',
  hindi: 'मैं आपके Tomato Live ऑर्डर में मदद कर सकता हूँ: ऑर्डर कहाँ है, कब आएगा, पेमेंट और कैंसिलेशन। आप क्या जानना चाहते हैं?',
};

const isOpen = (order: { status: OrderStatus }) => order.status !== 'DELIVERED' && order.status !== 'CANCELLED';
const MAX_LISTED = 5;

/** The person's orders as the assistant sees them: open ones first, then the newest finished ones. */
async function listChoices(user: AuthUser, wanted: string | null): Promise<OrderSummary[]> {
  if (user.role === 'admin') return []; // admins always name the order
  const orders = await listOrders(user, { limit: 50 });
  const sorted = [...orders.filter(isOpen), ...orders.filter((o) => !isOpen(o))];
  const listed = sorted.slice(0, MAX_LISTED);
  const missing = sorted.find((o) => o.id === wanted && !listed.includes(o));
  return missing ? [missing, ...listed.slice(0, MAX_LISTED - 1)] : listed;
}

const minutesAgo = (iso: string) => Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));

function suggest(view: OrderView): string[] {
  const { order, tracking } = view;
  switch (order.status) {
    case 'PLACED':
      return order.payment_status === 'PENDING' ? ['Did my payment go through?', 'Can I cancel it?'] : ['How long will it take?', 'Can I cancel it now?'];
    case 'ACCEPTED':
      return ['How much longer should I wait?', 'Can I cancel it now?', 'What happens to my payment if I cancel?'];
    case 'READY':
      return tracking.rider_id ? ['How far is the rider?', 'When will it arrive?'] : ['Why is it taking so long?', 'When will it arrive?'];
    case 'PICKED_UP':
      return ['How far is the rider?', 'How much longer should I wait?'];
    default:
      return [order.payment_status === 'REFUNDED' ? 'Did I get my refund?' : 'Was it late?', 'What about my previous order?'];
  }
}

export async function askSupport(user: AuthUser, input: z.infer<typeof askSchema>): Promise<SupportAnswer> {
  const id = input.conversation_id ?? randomUUID();
  const conversation = await loadConversation(user.id, id);
  const { focus, ...reply } = await composeReply(user, input, conversation);
  await saveConversation(user.id, id, focus, [...conversation.turns, { question: input.question, answer: reply.answer }]);
  return { ...reply, conversation_id: id };
}

async function composeReply(
  user: AuthUser,
  { question, order_id: requested }: z.infer<typeof askSchema>,
  { order_id: remembered, turns }: Awaited<ReturnType<typeof loadConversation>>,
): Promise<Reply & { focus: string | null }> {
  if (user.role === 'admin' && !requested && !remembered) throw new AppError(400, 'ORDER_REQUIRED', 'Admins must send an order_id');
  // Each order is loaded once, and only through loadView, which checks whose it is.
  const views = new Map<string, OrderView>();
  const viewOf = async (orderId: string) => {
    const view = views.get(orderId) ?? (await loadView(user, orderId));
    views.set(orderId, view);
    return view;
  };
  if (requested) await viewOf(requested); // refuses other people's orders before Groq is asked

  const orders = await listChoices(user, requested ?? remembered);
  const named = requested ?? remembered;
  if (!named && orders.length === 0) {
    return {
      answer: 'You have not placed any orders yet.',
      order_id: null, status: null, tool_calls: [], facts: {}, source: 'fallback', written_by: 'server', options: [],
      suggestions: [], focus: null,
    };
  }
  const open = orders.filter(isOpen);
  // With several open orders and no hint, the customer has to say which one they mean.
  const focus = named ?? (open.length > 1 ? null : (open[0] ?? orders[0])!.id);
  const ids = orders.length > 0 ? orders.map((o) => o.id) : [focus!];
  const list = ids.map((orderId, i) => {
    const o = orders[i];
    const about = o ? `from ${o.pickup.name}, ordered ${minutesAgo(o.created_at)} min ago, ${isOpen(o) ? 'open' : 'finished'}` : 'the order in question';
    return about + (orderId === focus ? ' (current order: "it" and "my order" mean this one)' : '');
  });

  const language = languageOf(question);
  const plan = await planLookups(question, turns, list);
  const source = plan ? 'ai' : 'fallback';
  if (plan && 'smallTalk' in plan) return { ...withoutLookup(await viewOf(focus ?? ids[0]!), language, plan.smallTalk), source, focus };

  let lookups: Lookup[] = plan ? addMissing(question, plan.lookups) : matchTools(question).map((name) => ({ name }));
  if (lookups.length === 0) {
    return { ...withoutLookup(await viewOf(focus ?? ids[0]!), language, { kind: 'off_topic', reply: '' }), source, focus };
  }
  if (!plan) lookups = pickOrderByWords(question, lookups, orders, focus);
  // The AI likes to guess, so its choice only counts when the customer did point to an order.
  if (!focus && (lookups.some((l) => !l.order) || !pointsToOrder(question, orders))) return { ...askWhichOrder(open), source, focus: null };

  const calls = lookups.map(({ name, order }) => ({ name, order_id: order ? ids[order - 1]! : focus! }));
  const asked: OrderView[] = [];
  for (const orderId of new Set(calls.map((c) => c.order_id))) asked.push(await viewOf(orderId));
  const results = calls.map(({ name, order_id }) => tools[name].run(views.get(order_id)!));
  const main = asked[0]!;

  const lines = [...new Set(results.flatMap((r) => r.lines))];
  const answer = lines.join(' ');
  // The status helps to answer directly, even when only the payment was looked up.
  const facts = [...new Set([...asked.map(describeStatus), ...lines])];
  const written = plan ? await writeReply(question, language, turns, facts) : null;
  const problem = written ? findProblem(written, facts.join(' '), asked.map(truthOf)) : null;
  if (problem) logger.warn({ problem }, 'support reply did not match the facts, using server wording');

  return {
    answer: written && !problem ? written : answer,
    order_id: main.order.id,
    status: main.order.status,
    tool_calls: calls,
    facts: Object.assign({}, ...results.map((r) => r.facts).reverse(), { status: main.order.status }),
    source,
    written_by: written && !problem ? 'ai' : 'server',
    options: [],
    suggestions: suggest(main),
    focus: main.order.id,
  };
}

/** Greetings, thanks and questions about something else. Nothing here may say anything about an order. */
function withoutLookup(view: OrderView, language: Language, { kind, reply }: SmallTalk) {
  const friendly = (kind === 'greeting' || kind === 'thanks') && reply.length <= 200 && !findProblem(reply, '', []);
  return {
    answer: friendly ? reply.trim() : SCOPE[language],
    order_id: view.order.id, status: view.order.status, tool_calls: [], facts: {},
    written_by: friendly ? ('ai' as const) : ('server' as const), options: [], suggestions: suggest(view),
  };
}

function askWhichOrder(open: OrderSummary[]) {
  const listed = open.slice(0, MAX_LISTED);
  const parts = listed.map((o) => `${o.pickup.name} (${shortStatus[o.status]})`);
  return {
    answer: `You have ${open.length} open orders: ${parts.join(', ')}. Which one do you mean?`,
    order_id: listed[0]!.id, status: listed[0]!.status, tool_calls: [], facts: {}, written_by: 'server' as const,
    options: listed.map((o) => ({ order_id: o.id, label: o.pickup.name, status: o.status })),
    suggestions: [],
  };
}
const shortStatus: Record<OrderStatus, string> = {
  PLACED: 'waiting for the restaurant', ACCEPTED: 'being prepared', READY: 'food is ready', PICKED_UP: 'on its way',
  DELIVERED: 'delivered', CANCELLED: 'cancelled',
};

function pointsToOrder(question: string, orders: OrderSummary[]): boolean {
  const text = question.toLowerCase();
  const names = orders.flatMap((o) => o.pickup.name.toLowerCase().split(/\s+/)).filter((word) => word.length > 3);
  return names.some((word) => text.includes(word)) || /\b(?:previous|last|latest|newest|recent|oldest|first|second|third|both|all|other|pichl\w+|pehl[aei]|dusr[aei]|dono)\b|पिछल|पहल|दूसर|दोनों/i.test(text);
}

/** The AI often picks one tool for a question with two parts, so topics it mentions by name are added. */
function addMissing(question: string, lookups: Lookup[]): Lookup[] {
  const missing = matchTools(question)
    .filter((name) => name === 'getCancellationOptions' || name === 'getPaymentStatus')
    .filter((name) => !lookups.some((l) => l.name === name));
  return [...lookups, ...missing.map((name) => ({ name, order: lookups[0]!.order }))].slice(0, 3);
}

/** Without Groq: a restaurant's name or "previous order" can still point to another order. */
function pickOrderByWords(question: string, lookups: Lookup[], orders: OrderSummary[], focus: string | null): Lookup[] {
  const text = question.toLowerCase();
  let index = orders.findIndex((o) => text.includes(o.pickup.name.toLowerCase()));
  if (index < 0 && asksForPrevious(question)) {
    const at = orders.findIndex((o) => o.id === focus);
    if (orders[at + 1]) index = at + 1;
  }
  return index < 0 ? lookups : lookups.map((l) => ({ ...l, order: index + 1 }));
}
