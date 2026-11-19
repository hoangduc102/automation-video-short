import { foldForMatching } from './normalize.ts';

export type Scale = 'hundred' | 'thousand' | 'million' | 'billion' | 'trillion';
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
  /** As written (folded), for messages. */
  text: string;
}

export const SCALE_VALUE: Readonly<Record<Scale, number>> = { hundred: 1e2, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const SCALE_WORDS = new Map<string, Scale>(Object.keys(SCALE_VALUE).map((word) => [word, word as Scale]));
/** `k` and `bn` count as scales only straight after digits (`5k`, `$2bn`). */
const DIGIT_SCALES = new Map<string, Scale>([...SCALE_WORDS, ['k', 'thousand'], ['bn', 'billion']]);

/** Symbols, codes and words for each currency, lowercase. */
const CURRENCY_NAMES: Readonly<Record<Currency, readonly string[]>> = {
  USD: ['$', 'us$', 'usd', 'dollar', 'dollars'],
  EUR: ['€', 'eur', 'euro', 'euros'],
  GBP: ['£', 'gbp', 'pound', 'pounds', 'sterling'],
  JPY: ['¥', 'jpy', 'yen'],
  VND: ['₫', 'vnd', 'dong', 'đồng'],
};
const CURRENCY_OF = new Map(Object.entries(CURRENCY_NAMES).flatMap(([code, names]) => names.map((name) => [name, code as Currency])));
const isWord = (name: string) => /^\p{L}+$/u.test(name);
const CURRENCY_SYMBOLS = [...CURRENCY_OF.keys()].filter((name) => !isWord(name));
const CURRENCY_WORDS = [...CURRENCY_OF.keys()].filter(isWord);
const PERCENT_NAMES = ['%', 'percent', 'per cent'];

/** The currency a unit token, symbol or word names (`USD`, `$`, `dollars`), if any. */
export function currencyOf(token: string): Currency | null {
  return CURRENCY_OF.get(token.toLowerCase()) ?? null;
}

/** The scale a unit token names (`million`), if any. */
export function scaleOf(token: string): Scale | null {
  return SCALE_WORDS.get(token.toLowerCase()) ?? null;
}

/** Whether a whole unit (`%`, `percent`, `percentage points`) means a percentage. */
export function isPercentUnit(unit: string): boolean {
  return /^(?:%|percent|per cent|percentage|percentage points?)$/.test(foldForMatching(unit));
}

/** Whether folded `text` names `currency` anywhere, as a symbol, code or word. */
export function mentionsCurrency(text: string, currency: Currency): boolean {
  return CURRENCY_NAMES[currency].some((name) => (isWord(name) ? hasWord(text, name) : text.includes(name)));
}

/** Whether folded `text` mentions a percentage. */
export function mentionsPercent(text: string): boolean {
  return PERCENT_NAMES.some((name) => (name === '%' ? text.includes(name) : hasWord(text, name)));
}

/** Whether folded `text` holds `word` as a whole word. */
export function hasWord(text: string, word: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(word)}(?![\\p{L}\\p{N}])`, 'u').test(text);
}

/** Equal up to floating-point noise, so 2.5 × 10⁶ equals 2500000. */
export function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** A regex alternation of literal names, longest first so `us$` wins over `$`. */
function oneOf(names: Iterable<string>): string {
  return [...names]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
}
const WORD_END = '(?![\\p{L}\\p{N}])';
const PERCENT = `(${oneOf(PERCENT_NAMES)})(?!\\p{L})`;
const CURRENCY_WORD = `(${oneOf(CURRENCY_WORDS)})${WORD_END}`;
const CURRENCY_SYMBOL = `(${oneOf(CURRENCY_SYMBOLS)})`;
/**
 * A figure in digits: thousands separators (`1,000`), a decimal point (`2.5`) or a decimal
 * comma (`9,99`), then an optional scale, percent and currency. Digits glued to a preceding
 * letter (`H2O`, `MP3`, `COVID-19`) are part of a name, not a figure.
 */
const DIGIT_FIGURE = new RegExp(
  '(?<![\\p{L}\\p{N}.,]|\\p{L}-)' +
    `${CURRENCY_SYMBOL}?\\s?` +
    '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?(?!\\d)|\\d+,\\d{1,2}(?!\\d)|\\d+(?:\\.\\d+)?)' +
    `(?:\\s?(${oneOf(DIGIT_SCALES.keys())})${WORD_END})?` +
    `(?:\\s?${PERCENT})?` +
    `(?:\\s?${CURRENCY_WORD})?`,
  'gu',
);
const DECIMAL_COMMA = /^\d+,\d{1,2}$/;
const PERCENT_AFTER = new RegExp(`^\\s?${PERCENT}`, 'u');
const CURRENCY_WORD_AFTER = new RegExp(`^\\s?${CURRENCY_WORD}`, 'u');
const CURRENCY_SYMBOL_BEFORE = new RegExp(`${CURRENCY_SYMBOL}\\s?$`, 'u');
const DIGIT_BEFORE = /\d\s?$/;

const SMALL_NUMBERS = new Map<string, number>(
  Object.entries({
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  }),
);
const WORD = /\p{L}+(?:-\p{L}+)*/gu;

/**
 * Every figure in `text`, in digits (`1,000`, `1000`, `9,99`, `$2.5 million`, `16%`, `5k`)
 * or in words (`sixteen`, `a hundred`, `twenty-five thousand`, `five percent`). A lone word
 * from zero to ten without a unit is ordinary language (`two plans`, `one of them`) and not
 * counted; in digits it is.
 */
export function findNumbers(text: string): NumberMention[] {
  const folded = foldForMatching(text);
  return [...digitFigures(folded), ...wordFigures(folded)];
}

function digitFigures(folded: string): NumberMention[] {
  const mentions: NumberMention[] = [];
  for (const match of folded.matchAll(DIGIT_FIGURE)) {
    const [whole, symbol, digits, scaleWord, percent, currencyWord] = match;
    const mantissa = Number(DECIMAL_COMMA.test(digits!) ? digits!.replace(',', '.') : digits!.replaceAll(',', ''));
    const scale = scaleWord === undefined ? null : DIGIT_SCALES.get(scaleWord)!;
    const currencyName = symbol ?? currencyWord;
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

function wordFigures(folded: string): NumberMention[] {
  const mentions: NumberMention[] = [];
  const tokens = [...folded.matchAll(WORD)].map((match) => ({ word: match[0], start: match.index, end: match.index + match[0].length }));
  const words = tokens.map((token) => token.word);
  for (let i = 0; i < tokens.length; ) {
    const spelled = spelledNumberAt(words, i);
    if (spelled === null) {
      i++;
      continue;
    }
    const first = tokens[i]!;
    const last = tokens[i + spelled.length - 1]!;
    i += spelled.length;
    const before = folded.slice(0, first.start);
    // `2.5 million`: the scale word belongs to the digits before it, which are already counted.
    if (SCALE_WORDS.has(first.word) && DIGIT_BEFORE.test(before)) continue;
    const after = folded.slice(last.end);
    const symbol = CURRENCY_SYMBOL_BEFORE.exec(before)?.[1];
    const word = CURRENCY_WORD_AFTER.exec(after)?.[1];
    const currency = symbol !== undefined ? currencyOf(symbol) : word !== undefined ? currencyOf(word) : null;
    const percent = PERCENT_AFTER.test(after);
    if (spelled.length > 1 || spelled.value > 10 || currency !== null || percent) {
      mentions.push({ ...spelled, currency, percent, text: folded.slice(first.start, last.end) });
    }
  }
  return mentions;
}

interface SpelledNumber {
  /** Words read; a hyphenated word such as `twenty-five` is one. */
  length: number;
  value: number;
  mantissa: number;
  scale: Scale | null;
}

/** The number spelled out from `words[start]`, such as `one hundred and five` or `a million`. */
function spelledNumberAt(words: readonly string[], start: number): SpelledNumber | null {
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
    if (word === 'a' && i === start && next !== undefined && SCALE_WORDS.has(next)) {
      length++;
      continue;
    }
    if (word === 'and' && joinable && next !== undefined && isNumberWord(next)) {
      length++;
      continue;
    }
    if (!isNumberWord(word)) break;
    for (const part of word.split('-')) {
      const small = SMALL_NUMBERS.get(part);
      if (small !== undefined) {
        current += small;
        scale = null;
        joinable = false;
        continue;
      }
      const partScale = SCALE_WORDS.get(part)!;
      if (partScale === 'hundred') {
        current = (current === 0 ? 1 : current) * 100;
        scale = null;
      } else {
        mantissa = current === 0 ? 1 : current;
        total += mantissa * SCALE_VALUE[partScale];
        current = 0;
        scale = partScale;
      }
      joinable = true;
    }
    length++;
  }
  if (length === 0) return null;
  const value = total + current;
  return scale === null ? { length, value, mantissa: value, scale } : { length, value, mantissa, scale };
}

/** A number word, or a compound of tens and a unit such as `twenty-five`; `fifty-fifty` is not one. */
function isNumberWord(word: string): boolean {
  const parts = word.split('-');
  if (parts.length === 1) return SMALL_NUMBERS.has(word) || SCALE_WORDS.has(word);
  const [tens, unit] = parts.map((part) => SMALL_NUMBERS.get(part));
  return parts.length === 2 && tens !== undefined && unit !== undefined && tens >= 20 && tens % 10 === 0 && unit >= 1 && unit <= 9;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
