import { countWords } from '../domain/duration-bucket.ts';
import { SCRIPT_LIMITS, type Claim, type Script } from '../domain/script.ts';
import { normalizeForComparison } from './normalize.ts';
import { policyProblems } from './policy.ts';
import { forEachLeaf, type ScriptPath, type VerificationProblem } from './problem.ts';
import {
  currencyOf,
  findNumbers,
  hasWord,
  mentionsCurrency,
  mentionsPercent,
  sameNumber,
  SCALE_VALUE,
  type Currency,
  type Scale,
} from './numbers.ts';

export { formatProblem, type VerificationProblem } from './problem.ts';

/** One Source Snapshot of the video's Source Pack, the sole ground truth for its claims. */
export interface SourcePackEntry {
  id: number;
  url: string;
  text: string;
}

/**
 * Layer 1 Check of a Zod-valid script against its Source Pack (plan §7.4, §7.6, ADR-0010):
 * code only, no LLM. Source quotes, numeric claims, figures without a claim, length limits,
 * the non-duplicated hook and the regex policy screen. Shared by `pipeline` (generation) and
 * `approver` (Gate 1 edits, ticket 08). Empty when the script passes.
 */
export function verifyLayer1(script: Script, pack: readonly SourcePackEntry[]): VerificationProblem[] {
  return [
    ...sourceProblems(script, pack),
    ...script.claims.flatMap(numericClaimProblems),
    ...unbackedNumberProblems(script),
    ...limitProblems(script),
    ...policyProblems(script),
  ];
}

/** Every claim cites a snapshot of the pack and quotes it; every scene cites known claims. */
function sourceProblems(script: Script, pack: readonly SourcePackEntry[]): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  const snapshots = new Map(pack.map((entry) => [entry.id, normalizeForComparison(entry.text)]));
  const claimIds = new Set(script.claims.map((claim) => claim.id));
  script.claims.forEach((claim, i) => {
    const text = snapshots.get(claim.snapshot_id);
    if (text === undefined) {
      problems.push({ path: ['claims', i, 'snapshot_id'], message: `claim ${claim.id} cites snapshot ${claim.snapshot_id}, which is not in the Source Pack` });
    } else if (!text.includes(normalizeForComparison(claim.source_quote))) {
      problems.push({
        path: ['claims', i, 'source_quote'],
        message: `the quote of claim ${claim.id} was not found in snapshot ${claim.snapshot_id}; copy it verbatim from the snapshot`,
      });
    }
  });
  script.scenes.forEach((scene, i) => {
    for (const claimId of scene.claim_ids) {
      if (!claimIds.has(claimId)) problems.push({ path: ['scenes', i, 'claim_ids'], message: `scene ${scene.id} references unknown claim ${claimId}` });
    }
  });
  return problems;
}

const UNIT_FILLER = new Set(['per', 'a', 'an', 'of', 'the', 'in', 'on', 'for', 'to']);
const PERCENT_UNIT = /^(%|percent|per cent|percentage|percentage points?)$/;
const SCALE_WORDS = new Set<string>(['thousand', 'million', 'billion', 'trillion']);

interface UnitParts {
  currencies: Currency[];
  percent: boolean;
  scales: Scale[];
  words: string[];
}

/** `million USD` → scale `million`, currency USD; `shoppers per day` → words `shoppers`, `day`. */
function unitParts(unit: string | null): UnitParts {
  const parts: UnitParts = { currencies: [], percent: false, scales: [], words: [] };
  if (unit === null) return parts;
  const lower = normalizeForComparison(unit).toLowerCase();
  if (PERCENT_UNIT.test(lower)) return { ...parts, percent: true };
  for (const token of lower.split(/[\s/]+/).filter((t) => t !== '' && !UNIT_FILLER.has(t))) {
    const currency = currencyOf(token);
    if (currency !== null) parts.currencies.push(currency);
    else if (token === '%' || PERCENT_UNIT.test(token)) parts.percent = true;
    else if (SCALE_WORDS.has(token)) parts.scales.push(token as Scale);
    else parts.words.push(token);
  }
  return parts;
}

/**
 * A numeric claim's value appears in its quote, in any format (1,000 / 1000 / 1 thousand),
 * and the quote names its currency and unit (plan §7.4).
 */
function numericClaimProblems(claim: Claim, i: number): VerificationProblem[] {
  if (claim.type !== 'numeric') return [];
  const at = (field: string, message: string) => [{ path: ['claims', i, field], message }];
  const { value } = claim;
  if (value === null) return at('value', `numeric claim ${claim.id} has no value; give the figure, or make the claim qualitative`);
  const unit = unitParts(claim.unit);
  const mentions = findNumbers(claim.source_quote).filter(
    (m) => sameNumber(m.value, value) || (m.scale !== null && unit.scales.includes(m.scale) && sameNumber(m.mantissa, value)),
  );
  if (mentions.length === 0) return at('value', `claim ${claim.id}: the value ${value} does not appear in its quote`);
  const compatible = mentions.filter((m) => (m.currency === null || unit.currencies.includes(m.currency)) && (!m.percent || unit.percent));
  if (compatible.length === 0) {
    const m = mentions[0]!;
    const given = m.currency !== null ? `in ${m.currency}` : 'as a percentage';
    return at('unit', `claim ${claim.id}: the quote gives ${value} ${given}, but the claim's unit is "${claim.unit ?? ''}"`);
  }
  const quote = normalizeForComparison(claim.source_quote).toLowerCase();
  const missing = [
    ...unit.currencies.filter((c) => !compatible.some((m) => m.currency === c) && !mentionsCurrency(quote, c)),
    ...(unit.percent && !compatible.some((m) => m.percent) && !mentionsPercent(quote) ? [claim.unit!] : []),
    ...unit.scales.filter((s) => !compatible.some((m) => m.scale === s) && !hasWord(quote, s)),
    ...unit.words.filter((w) => !wordVariants(w).some((variant) => hasWord(quote, variant))),
  ];
  return missing.length === 0 ? [] : at('unit', `claim ${claim.id}: the unit ${missing.join(', ')} does not appear in its quote`);
}

/** `shopper` and `shoppers` name the same unit. */
function wordVariants(word: string): string[] {
  if (word.endsWith('es')) return [word, word.slice(0, -2), word.slice(0, -1)];
  if (word.endsWith('s')) return [word, word.slice(0, -1)];
  return [word, `${word}s`, `${word}es`];
}

/**
 * Every figure spoken or shown (hook, narration, headline, scene data) must map to a numeric
 * claim: equal its value or a figure in its quote, in any format (plan §7.4). A script
 * without source figures states qualitative rules instead.
 */
function unbackedNumberProblems(script: Script): VerificationProblem[] {
  const backed: number[] = [];
  for (const claim of script.claims) {
    if (claim.type !== 'numeric') continue;
    if (claim.value !== null) {
      backed.push(claim.value);
      for (const scale of unitParts(claim.unit).scales) backed.push(claim.value * SCALE_VALUE[scale]);
    }
    backed.push(...findNumbers(claim.source_quote).map((m) => m.value));
  }
  const isBacked = (value: number) => backed.some((b) => sameNumber(b, value));
  const problems: VerificationProblem[] = [];
  const check = (path: ScriptPath, value: unknown) => {
    const figures = typeof value === 'number' ? [{ value, text: String(value) }] : typeof value === 'string' ? findNumbers(value) : [];
    for (const figure of figures) {
      if (!isBacked(figure.value)) {
        problems.push({ path, message: `number "${figure.text}" has no matching claim; remove it or back it with a numeric claim that quotes it` });
      }
    }
  };
  check(['hook'], script.hook);
  script.scenes.forEach((scene, i) => {
    check(['scenes', i, 'narration'], scene.narration);
    check(['scenes', i, 'headline'], scene.headline);
    forEachLeaf(scene.data, ['scenes', i, 'data'], check);
  });
  return problems;
}

/**
 * The limits Zod does not enforce (plan §7.3, ADR-0010): hook length, chart label length, and
 * a first scene that does not start by repeating the hook.
 */
function limitProblems(script: Script): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  const hookWords = countWords(script.hook);
  if (hookWords > SCRIPT_LIMITS.hookWords) {
    problems.push({ path: ['hook'], message: `the hook has ${hookWords} words; at most ${SCRIPT_LIMITS.hookWords}` });
  }
  const hook = wordsOf(script.hook);
  const opening = wordsOf(script.scenes[0]!.narration).slice(0, hook.length);
  if (hook.length > 0 && opening.length === hook.length && opening.every((word, i) => word === hook[i])) {
    problems.push({
      path: ['scenes', 0, 'narration'],
      message: 'the first scene must not start with the hook; the hook is spoken once, before it',
    });
  }
  script.scenes.forEach((scene, i) =>
    forEachLeaf(scene.data, ['scenes', i, 'data'], (path, value) => {
      if (path.at(-1) !== 'label' || typeof value !== 'string') return;
      const chars = [...value].length;
      if (chars > SCRIPT_LIMITS.labelChars) {
        problems.push({ path, message: `the label has ${chars} characters; at most ${SCRIPT_LIMITS.labelChars}` });
      }
    }),
  );
  return problems;
}

/** Lowercase words without punctuation, for comparing spoken text. */
function wordsOf(text: string): string[] {
  return normalizeForComparison(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}
