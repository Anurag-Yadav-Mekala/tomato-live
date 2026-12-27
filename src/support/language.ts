export type Language = 'english' | 'hindi' | 'hinglish';

// Hindi words written in Latin letters that are not also English words.
const HINGLISH =
  /\b(?:hai|hain|kya|kab|kaha+n?|kidhar|mera|meri|mere|mujhe|aap|aapka|kitn[aei]|nahi+n?|abhi|khana|kyu+n?|kyon|bhai|yaar|karo|karna|kar(?:na)? sakt[aei]|raha|rahi|rahe|gaya|gayi|hua|hoga|aayega|ayega|paisa|paise|wapas|bata+o|pichl\w+|jaldi|bhook\w*|dhanyavaa?d|shukriya|namaste)\b/i;

/** The language of this message, so an answer never switches language because of earlier ones. */
export const languageOf = (text: string): Language =>
  /[\u0900-\u097f]/.test(text) ? 'hindi' : HINGLISH.test(text) ? 'hinglish' : 'english';
