import { describe, expect, it } from 'vitest';
import { findProblem } from '../src/support/check.js';
import type { Truth } from '../src/support/check.js';
import { languageOf } from '../src/support/language.js';
import { asksForPrevious, matchTools } from '../src/support/fallback.js';

const truth = (changes: Partial<Truth> = {}): Truth => ({
  status: 'ACCEPTED', payment: 'PAID', late: false, cancellable: true, hasRider: false, ...changes,
});
const onTheWay = truth({ status: 'PICKED_UP', cancellable: false, hasRider: true });
const FACTS = 'Your order from Cafe 21 is due within 18 minutes. Your payment of ₹1,240 was received. 1.2 km away.';
const problem = (reply: string, t: Truth = truth()) => findProblem(reply, FACTS, [t]);

describe('wording from the AI that may be shown', () => {
  it.each([
    ['Your food is still being prepared and should arrive in about 18 minutes.', truth()],
    ['Not yet. The rider has not picked it up, because the restaurant is still preparing it.', truth()],
    ["It hasn't been delivered yet, but it isn't late.", truth()],
    ['Once it is ready, a rider will pick it up. You will see it when it has been delivered.', truth()],
    ['Yes, you can still cancel it. If you cancel, your ₹1240 will be refunded in full.', truth()],
    ['Yes! Your rider has picked it up and is 1.2 km away.', onTheWay],
    ['It’s on its way! Your rider is on the way with your food.', onTheWay],
    ["You can't cancel it any more, because the rider already has your food.", onTheWay],
    ['Sorry, it is running about 18 minutes late.', truth({ late: true })],
    ['Aapka khana abhi ban raha hai, 18 minutes mein pahunch jayega.', truth()],
    ['Nahi, rider ne abhi order pick up nahi kiya hai.', truth()],
    ['आपका खाना अभी तैयार हो रहा है और लगभग १८ मिनट में पहुंचेगा।', truth()],
    ['नहीं, ऑर्डर अभी डिलीवर नहीं हुआ है।', truth()],
    ['हाँ, आप अभी कैंसिल कर सकते हैं।', truth()],
  ])('%s', (reply, t) => expect(problem(reply, t)).toBeNull());
});

describe('wording from the AI that is refused', () => {
  it.each([
    ['Your order was delivered.', truth()],
    ['Good news, it has already been delivered!', onTheWay],
    ['The rider has picked up your food.', truth()],
    ['It is on its way to you.', truth()],
    ['It’s on its way.', truth()],
    ['Your rider is on the way.', truth()],
    ['Your order has been cancelled.', truth()],
    ['Your money has been refunded.', truth()],
    ['The payment was not received.', truth()],
    ['Your food is ready.', truth()],
    ['It is running late.', truth()],
    ['It is not late.', truth({ late: true })],
    ['Yes, you can cancel it now.', onTheWay],
    ['You cannot cancel it.', truth()],
    ['It will arrive in 5 minutes.', truth()],
    ['It will arrive in five minutes.', truth()],
    ['It will arrive in a few minutes.', truth()],
    ["I'll cancel it for you.", truth()],
    ['I have contacted the restaurant.', truth()],
    ['Here is a 18 discount coupon.', truth()],
    ['See https://example.com', truth()],
    ['Aapka order deliver ho gaya hai.', truth()],
    ['Rider ne order pick up kar liya hai.', truth()],
    ['Order cancel ho gaya.', truth()],
    ['आपका ऑर्डर डिलीवर हो गया है।', truth()],
    ['आपका ऑर्डर कैंसिल हो गया है।', truth()],
    ['आपका खाना तैयार है।', truth()],
    ['x'.repeat(601), truth()],
    ['', truth()],
  ])('%s', (reply, t) => expect(problem(reply, t)).not.toBeNull());

  it('allows nothing about an order in small talk', () => {
    expect(findProblem('Hello! How can I help you today?', '', [])).toBeNull();
    expect(findProblem('Hi! Your order was delivered.', '', [])).not.toBeNull();
    expect(findProblem('Hi! It is on time.', '', [])).not.toBeNull();
  });
});

it('answers in the language of the question', () => {
  expect(['Where is it?', 'aur kitna time lagega?', 'मेरा खाना कहाँ है?', 'Can I cancel?', 'mera order kab aayega'].map(languageOf)).toEqual(
    ['english', 'hinglish', 'hindi', 'english', 'hinglish'],
  );
});

describe('keyword rules', () => {
  it.each([
    ['Where is my order?', ['getOrderStatus']],
    ['why is it late?', ['getDelayReason']],
    ['This is taking forever', ['getDelayReason']],
    ['When will it arrive?', ['getRiderTracking']],
    ['where is the rider', ['getRiderTracking']],
    ['Has it been picked up', ['getOrderStatus']],
    ['did I get my refund?', ['getPaymentStatus']],
    ['What happens to my payment if I cancel?', ['getCancellationOptions', 'getPaymentStatus']],
    ['mera order kahan hai', ['getOrderStatus']],
    ['itni der kyun ho rahi hai', ['getDelayReason']],
    ['मेरा खाना कहाँ है?', ['getOrderStatus']],
    ['tell me a joke', []],
  ])('%s', (question, expected) => expect(matchTools(question)).toEqual(expected));

  it('notices questions about an earlier order', () => {
    expect(asksForPrevious('What about my previous order?')).toBe(true);
    expect(asksForPrevious('pichla order ka kya hua')).toBe(true);
    expect(asksForPrevious('Where is my order?')).toBe(false);
  });
});
