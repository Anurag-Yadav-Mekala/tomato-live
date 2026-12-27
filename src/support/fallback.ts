import type { ToolName } from './tools.js';

// Used when Groq is unavailable: keyword rules for English, Hinglish and Hindi.

const rules: [ToolName, RegExp][] = [
  ['getCancellationOptions', /\bcancel\w*|कैंसिल|कैंसल|रद्द/i],
  ['getPaymentStatus', /\b(?:pay|paid|payment|refund\w*|money|charged?|paisa|paise)\b|पैसे|पैसा|रिफंड|भुगतान|पेमेंट/i],
  ['getDelayReason', /\b(?:why|late|delay(?:ed)?|slow|so long|taking|waiting|overdue|stuck|kyu+n?|kyon|der|deri)\b|क्यों|देर|लेट/i],
  ['getRiderTracking', /\b(?:rider|driver|courier|eta|arriv\w*|how (?:far|long|much longer)|when|kab|kitni|kitna)\b|राइडर|ड्राइवर|कब|कितन/i],
  ['getOrderStatus', /\b(?:where|status|order|food|ready|track\w*|deliver\w*|picked|kaha+n?|khana|mera|meri)\b|कहाँ|कहां|खाना|ऑर्डर|आर्डर/i],
];

/** The tools whose words appear in the question, at most two. Empty when nothing matches. */
export function matchTools(question: string): ToolName[] {
  const matches = rules.filter(([, words]) => words.test(question)).map(([name]) => name);
  // "Where is my order and why is it late": the other tools already include the status.
  const special = matches.filter((name) => name !== 'getOrderStatus');
  return (special.length > 0 ? special : matches).slice(0, 2);
}

export const asksForPrevious = (question: string) => /\b(?:previous|last|earlier|older|pichhl\w+|pichl\w+)\b[^.?]*\b(?:order|one|wala)\b|पिछल/i.test(question);
