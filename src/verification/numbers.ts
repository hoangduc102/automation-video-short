import { normalizeForComparison } from './normalize.ts';

export type Scale = 'thousand' | 'million' | 'billion' | 'trillion';
export type Currency = 'USD' | 'EUR' | 'GBP' | 'JPY' | 'VND';

/** One figure found in a text, such as `$2.5 million`, `1,000`, `16%` or `sixteen`. */
export interface NumberMention {
  /** The figure with its scale applied: 2500000 for `$2.5 million`. */
  value: number;
  /** The figure before its scale word: 2.5 for `$2.5 million`. */
  mantissa: number;
  scale: Scale | null;
  currency: Currency | null;
  percent: boolean;
  /** As written, for messages. */
  text: string;
}

const SCALES: Readonly<Record<string, Scale>> = {
  thousand: 'thousand',
  k: 'thousand',
  million: 'million',
  billion: 'billion',
  bn: 'billion',
  trillion: 'trillion',
};
export const SCALE_VALUE: Readonly<Record<Scale, number>> = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };

/** Symbols, codes and words for each currency, lowercase. */
const CURRENCY_NAMES: Readonly<Record<Currency, readonly string[]>> = {
  USD: ['$', 'us$', 'usd', 'dollar', 'dollars'],
  EUR: ['€', 'eur', 'euro', 'euros'],
  GBP: ['£', 'gbp', 'pound', 'pounds', 'sterling'],
  JPY: ['¥', 'jpy', 'yen'],
  VND: ['₫', 'vnd', 'dong', 'đồng'],
};
const CURRENCY_OF = new Map(Object.entries(CURRENCY_NAMES).flatMap(([code, names]) => names.map((name) => [name, code as Currency])));

/** The currency a unit token, symbol or word names (`USD`, `$`, `dollars`), if any. */
export function currencyOf(token: string): Currency | null {
  return CURRENCY_OF.get(token.toLowerCase()) ?? null;
}

/** Whether `text` names `currency` anywhere, as a symbol, code or word. */
export function mentionsCurrency(text: string, currency: Currency): boolean {
  const lower = normalizeForComparison(text).toLowerCase();
  return CURRENCY_NAMES[currency].some((name) => (/^\p{L}+$/u.test(name) ? hasWord(lower, name) : lower.includes(name)));
}

export function mentionsPercent(text: string): boolean {
  const lower = normalizeForComparison(text).toLowerCase();
  return lower.includes('%') || /\bper ?cent\b/.test(lower);
}

export function hasWord(lowerText: string, word: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(word)}(?![\\p{L}\\p{N}])`, 'u').test(lowerText);
}

/** Equal up to floating-point noise, so 2.5 × 10⁶ equals 2500000. */
export function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

const CURRENCY_PREFIX = '(us\\$|\\$|€|£|¥|₫)?\\s?';
const DIGITS = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)';
const SCALE_SUFFIX = '(?:\\s?(thousand|million|billion|trillion|bn|k)(?!\\p{L}))?';
const PERCENT_SUFFIX = '(?:\\s?(%|percent(?!\\p{L})|per cent(?!\\p{L})))?';
const CURRENCY_SUFFIX = '(?:\\s?(usd|eur|gbp|jpy|vnd|dollars?|euros?|pounds?|yen|dong|đồng)(?!\\p{L}))?';
/**
 * A figure in digits. Digits glued to a preceding letter (`H2O`, `MP3`, `COVID-19`) are part
 * of a name, not a figure.
 */
const DIGIT_FIGURE = new RegExp(
  `(?<![\\p{L}\\p{N}.,]|\\p{L}-)${CURRENCY_PREFIX}${DIGITS}${SCALE_SUFFIX}${PERCENT_SUFFIX}${CURRENCY_SUFFIX}`,
  'gu',
);

const SMALL = new Map<string, number>(
  Object.entries({
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  }),
);
const WORD_SCALES = new Map<string, Scale>([
  ['thousand', 'thousand'],
  ['million', 'million'],
  ['billion', 'billion'],
  ['trillion', 'trillion'],
]);
const WORD = /\p{L}+(?:-\p{L}+)*/gu;
const PERCENT_AFTER = /^\s?(%|percent(?!\p{L})|per cent(?!\p{L}))/u;
const WORD_AFTER = /^\s?(\p{L}+)/u;
const SYMBOL_BEFORE = /(us\$|\$|€|£|¥|₫)\s?$/;

/**
 * Every figure in `text`, in digits (`1,000`, `1000`, `$2.5 million`, `16%`, `5k`) or in
 * words (`sixteen`, `a hundred`, `twenty-five thousand`). A lone word from zero to ten is
 * ordinary language (`two plans`, `one of them`) and not counted; in digits it is.
 */
export function findNumbers(text: string): NumberMention[] {
  const lower = normalizeForComparison(text).toLowerCase();
  return [...digitFigures(lower), ...wordFigures(lower)];
}

function digitFigures(lower: string): NumberMention[] {
  const mentions: NumberMention[] = [];
  for (const match of lower.matchAll(DIGIT_FIGURE)) {
    const [whole, prefix, digits, scaleWord, percent, suffix] = match;
    const mantissa = Number(digits!.replaceAll(',', ''));
    const scale = scaleWord === undefined ? null : SCALES[scaleWord]!;
    const currencyName = prefix ?? suffix;
    mentions.push({
      value: scale === null ? mantissa : mantissa * SCALE_VALUE[scale],
      mantissa,
      scale,
      currency: currencyName === undefined ? null : currencyOf(currencyName),
      percent: percent !== undefined,
      text: whole.trim(),
    });
  }
  return mentions;
}

function wordFigures(lower: string): NumberMention[] {
  const mentions: NumberMention[] = [];
  const words = [...lower.matchAll(WORD)].map((match) => ({ word: match[0], start: match.index, end: match.index + match[0].length }));
  for (let i = 0; i < words.length; ) {
    const run = numberRun(words.map((w) => w.word), i);
    if (run === null) {
      i++;
      continue;
    }
    const first = words[i]!;
    const last = words[i + run.length - 1]!;
    if (run.length > 1 || run.value > 10) {
      const after = lower.slice(last.end);
      const symbol = SYMBOL_BEFORE.exec(lower.slice(0, first.start))?.[1];
      const word = WORD_AFTER.exec(after)?.[1];
      mentions.push({
        ...run,
        currency: symbol !== undefined ? currencyOf(symbol) : word !== undefined ? currencyOf(word) : null,
        percent: PERCENT_AFTER.test(after),
        text: lower.slice(first.start, last.end),
      });
    }
    i += run.length;
  }
  return mentions;
}

interface Run {
  /** Words consumed; a hyphenated word such as `twenty-five` is one. */
  length: number;
  value: number;
  mantissa: number;
  scale: Scale | null;
}

/** The spelled-out number starting at `words[start]`, such as `one hundred and five` or `a million`. */
function numberRun(words: readonly string[], start: number): Run | null {
  let total = 0;
  let current = 0;
  let length = 0;
  let scale: Scale | null = null;
  let mantissa = 0;
  /** `and` may join after `hundred` or a scale word: `one hundred and five`. */
  let joinable = false;
  for (let i = start; i < words.length; i++) {
    const word = words[i]!;
    const next = words[i + 1];
    if (word === 'a' && i === start && next !== undefined && (next === 'hundred' || WORD_SCALES.has(next))) {
      length++;
      continue;
    }
    if (word === 'and' && joinable && next !== undefined && isNumberWord(next)) {
      length++;
      continue;
    }
    if (!isNumberWord(word)) break;
    for (const part of word.split('-')) {
      const small = SMALL.get(part);
      const partScale = WORD_SCALES.get(part);
      if (small !== undefined) {
        current += small;
        scale = null;
        joinable = false;
      } else if (partScale !== undefined) {
        mantissa = current === 0 ? 1 : current;
        total += mantissa * SCALE_VALUE[partScale];
        current = 0;
        scale = partScale;
        joinable = true;
      } else {
        current = (current === 0 ? 1 : current) * 100;
        scale = null;
        joinable = true;
      }
    }
    length++;
  }
  if (length === 0) return null;
  const value = total + current;
  return scale === null ? { length, value, mantissa: value, scale } : { length, value, mantissa, scale };
}

function isNumberWord(word: string): boolean {
  return word.split('-').every((part) => SMALL.has(part) || part === 'hundred' || WORD_SCALES.has(part));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
