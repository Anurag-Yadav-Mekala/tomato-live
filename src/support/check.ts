import type { Order } from '../orders/schemas.js';

/** What is really true about an order. */
export type Truth = {
  status: Order['status'];
  payment: Order['payment_status'];
  late: boolean;
  cancellable: boolean;
  hasRider: boolean;
};

const NOT = /\b(?:not|never|no longer|cannot|yet to|nahi+n?|nhi|mat)\b|नहीं|नही/i;
/** The sentence talks about a condition or the future, so it does not say that something happened. */
const NOT_YET = /\b(?:if|when|once|until|till|after|before|unless|as soon as|whether|will|would|to be|agar|jab|jaise hi|tab|baad|pehle)\b|अगर|यदि|जब|तब|बाद|पहले/i;

type Claim = { says: RegExp; isTrue: (t: Truth) => boolean; event?: true };
const oneOf = (...list: Truth['status'][]) => (t: Truth) => list.includes(t.status);

/**
 * Sentences about an order that could be wrong, in English, Hinglish and Hindi. Each one is
 * compared with the real order. `event` marks things that happen, which may also be spoken of
 * as conditions ("once it is picked up").
 */
const claims: Claim[] = [
  {
    says: /\b(?:been|was|is|got|already|just|has|have)\s+(?:not |already |now |just |successfully )*(?:delivered|arrived)\b|\breached you\b|\bdeliver(?:ed|y)?\s+(?:ho|kar|ki)?\s*(?:ja\s*)?(?:gay[aie]|chuk[aie]|di(?:ya)?)\b|\bpahu?nch\s+(?:gay|chuk)|(?:डिलीवर|डिलिवर|डिलीवरी|पहुंच|पहुँच)\s*(?:हो|कर)?\s*(?:गय|गई|चुक|दिय|दी)/i,
    isTrue: oneOf('DELIVERED'), event: true,
  },
  {
    says: /\bpicked\s+(?:\w+\s+){0,3}up\b|\bcollected\b|\bpick(?:ed)?[\s-]*(?:up)?\s+(?:ho|kar)\s+(?:gay|li|chuk)|(?:पिक\s*अप|पिकअप|उठा)\s*(?:हो|कर)?\s*(?:गय|गई|लिय|ली|चुक)/i,
    isTrue: oneOf('PICKED_UP', 'DELIVERED'), event: true,
  },
  { says: /\bon\s+its\s+way\b|\bway to you\b|\bout for delivery\b|\bheading (?:to you|your way)\b/i, isTrue: oneOf('PICKED_UP'), event: true },
  { says: /\bon\s+(?:the|his|her|their)\s+way\b/i, isTrue: (t) => t.hasRider && ['READY', 'PICKED_UP'].includes(t.status), event: true },
  { says: /\braa?ste\s+me|रास्ते में/i, isTrue: (t) => t.hasRider && ['READY', 'PICKED_UP'].includes(t.status) },
  {
    says: /\b(?:been|was|is|got|already|have|has)\s+(?:not |already |now |just )*cancell?ed\b|\bcancel\s+ho\s+(?:gay|chuk)|(?:कैंसिल|कैंसल|रद्द)\s*(?:हो|कर)\s*(?:गय|गई|चुक|दिय)/i,
    isTrue: oneOf('CANCELLED'), event: true,
  },
  {
    says: /\b(?:been|was|were|got|already|have|has)\s+(?:not |already |fully |just )*refunded\b|\brefund\s+(?:has been|was|is)\s+(?:processed|issued|done|complete|sent)|\brefund\s+(?:ho|kar|mil)\s+(?:gay|chuk|diy)|(?:रिफंड|वापस)\s*(?:हो|कर|मिल)\s*(?:गय|गई|चुक|दिय)/i,
    isTrue: (t) => t.payment === 'REFUNDED', event: true,
  },
  {
    says: /\bpayment\b[^.]*\b(?:received|successful|gone through|went through|complete)|\b(?:you have|you've|already)\s+(?:already )?paid\b|\bis paid\b|\bpayment\s+(?:ho|mil)\s+(?:gay|chuk)|(?:भुगतान|पेमेंट)\s*(?:हो|मिल)\s*(?:गय|चुक)/i,
    isTrue: (t) => t.payment !== 'PENDING', event: true,
  },
  {
    says: /\b(?:is|are|it's|was|running|arrived|still)\s+(?:(?:not|a|bit|little|about|around|quite|very|still|running|already|\d+|minutes?|mins?)\s+)*(?:late|delayed|behind schedule)\b|\b(?:late|delay)\s+(?:hai|ho\s+(?:rah|gay)|chal)|लेट\s*(?:है|हो|चल)|देर\s*(?:से|हो)\s*(?:रह|गई|चल)/i,
    isTrue: (t) => t.late,
  },
  { says: /\bon\s+(?:time|schedule|track)\b|\btime\s+(?:par|pe)\b|समय पर/i, isTrue: (t) => !t.late },
  {
    says: /\bcan(?:not)?\s+(?:no longer |still |now |also |only )*(?:be )?cancel|\bcancel(?:led)?\s+(?:\w+\s+){0,2}(?:kar|ho)\s+sak|(?:कैंसिल|कैंसल|रद्द)\s*(?:\S+\s+)?(?:कर|हो)\s*सक/i,
    isTrue: (t) => t.cancellable,
  },
  {
    says: /\b(?:is|now|already)\s+(?:not |already |now )*ready\b|\btai?yaa?r\s+(?:hai|ho\s+(?:gay|chuk))|तैयार\s*(?:है|हो\s*(?:गय|चुक))/i,
    isTrue: oneOf('READY', 'PICKED_UP', 'DELIVERED'), event: true,
  },
  {
    says: /\b(?:being prepared|being cooked|preparing|cooking)\b|\b(?:tai?yaa?r\s+(?:kar|ho)|ban|bana)\s+rah|(?:तैयार\s*(?:कर|हो)|बन|बना)\s*रह/i,
    isTrue: oneOf('ACCEPTED'),
  },
  // Things nobody may promise. The assistant only reads, and there is no compensation.
  { says: /\bI(?:'ll|'ve|'m| will| have| can| am)?\s+(?:now |just |also )*(?:cancel|refund|contact|call|notif|escalat|arrang|ask|inform)/i, isTrue: () => false },
  { says: /\b(?:discount|coupon|voucher|compensat\w*|cashback|free (?:meal|delivery|food))\b|डिस्काउंट|कूपन|मुआवज/i, isTrue: () => false },
];

const amount = String.raw`(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty|half|an?|few|couple(?: of)?|ek|do|teen|ch?aa?r|paa?nch|das|pandrah|bees|tees|aadh[ae])`;
/** Numbers written as words cannot be compared, so they are not accepted for times and distances. */
const WORD_NUMBER = new RegExp(String.raw`\b${amount}\s+(?:more\s+)?(?:minutes?|mins?|hours?|kms?|kilomet\w+|ghant\w+|metres?|meters?)\b`, 'i');

const numbersIn = (text: string) =>
  (text
    .replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)))
    .match(/\d+(?:[.,]\d+)*/g) ?? []
  ).map((n) => Number(n.replaceAll(',', '')));

const MAX_LENGTH = 600;

/**
 * Whether a reply written by the AI may be shown. Every number must come from the facts, and no
 * sentence may contradict the orders it is about. Anything doubtful is refused, and the customer
 * gets the server's own wording instead. Returns what is wrong, or null.
 */
export function findProblem(reply: string, facts: string, truths: Truth[]): string | null {
  const text = reply.replace(/[’‘]/g, "'").replace(/\bcan't\b/gi, 'cannot').replace(/n't\b/gi, ' not').trim();
  if (!text || text.length > MAX_LENGTH) return 'length';
  if (/https?:|www\.|[<>{}[\]|`]|\*\*/.test(text)) return 'format';
  const known = new Set(numbersIn(facts));
  if (numbersIn(text).some((n) => !known.has(n))) return 'number';
  if (WORD_NUMBER.test(text)) return 'number in words';

  for (const part of text.split(/[.!?;,\n।]|\s[-–—]\s|\b(?:but|and|because|lekin|aur|kyunki|kyonki)\b|लेकिन|और|क्योंकि/i)) {
    for (const { says, isTrue, event } of claims) {
      if (!says.test(part) || (event && NOT_YET.test(part))) continue;
      const denied = NOT.test(part);
      const right = truths.length > 0 && truths.some((t) => isTrue(t) !== denied);
      if (!right) return `claim: ${part.trim().slice(0, 80)}`;
    }
  }
  return null;
}
