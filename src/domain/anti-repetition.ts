import { createHash } from 'node:crypto';
// Type-only: script.ts imports ANGLE_TYPES from here for the brief schema.
import type { Script } from './script.ts';

/**
 * The five Angle Types of plan §7.1 (GLOSSARY: Angle Type), as stored in `angle_type`. The
 * brief chooses one; it never repeats the previous video's (story 21).
 */
export const ANGLE_TYPES = [
  'counter-intuitive',
  'brand-comparison',
  'real-world-consequence',
  'effect-boundary',
  'common-trap',
] as const;
export type AngleType = (typeof ANGLE_TYPES)[number];

/**
 * The five Structure Templates of plan §7.1, as stored in `structure_id`. Admission assigns
 * one at random, never the previous video's (operator decision, 2026-11-20).
 */
export interface StructureTemplate {
  id: string;
  /** The narrative arc, as the scriptwriter is told it. */
  arc: string;
}

export const STRUCTURE_TEMPLATES: readonly StructureTemplate[] = [
  { id: 'misconception-mechanism-limit', arc: 'Misconception → Mechanism → Limit' },
  { id: 'case-rule-exception', arc: 'Case → Rule → Exception' },
  { id: 'question-thought-experiment-conclusion', arc: 'Question → Thought experiment → Conclusion' },
  { id: 'before-after', arc: 'Before and After' },
  { id: 'three-signs', arc: 'Three signs' },
];

/** A script's `component_hash` must differ from that of each of this many recent videos (plan §9). */
export const COMPONENT_HASH_WINDOW = 5;

/** Gate 1 warns about likeness to this many previous videos (plan §7.6). */
export const SIMILARITY_WINDOW = 2;

/** Gate 1 warns when this share of content words is shared (operator decision, 2026-11-20). */
export const WORD_OVERLAP_WARNING = 0.35;

/** The scene components in order: what `component_hash` is computed from (ADR-0009 §1). */
export function componentSequence(script: Script): string[] {
  return script.scenes.map((scene) => scene.component);
}

/** SHA-256 of the scene component sequence, computed from `script_json` before rendering. */
export function componentHash(script: Script): string {
  return createHash('sha256').update(JSON.stringify(componentSequence(script)), 'utf8').digest('hex');
}

/** Short words that say nothing about the topic and would inflate the overlap of any two scripts. */
const STOPWORDS = new Set(
  'about after again also because been before being both does from have into just like many more most much only other over same some such than that their them then there these they this those through very what when where which while will with would your'.split(
    ' ',
  ),
);

function contentWords(script: Script): Set<string> {
  const spoken = [script.hook, ...script.scenes.map((scene) => scene.narration)];
  const text = [script.title, ...spoken, script.closing_question].join(' ').toLowerCase();
  return new Set(text.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 4 && !STOPWORDS.has(word)));
}

/** Jaccard overlap of the content words (4+ letters, no stopwords) of what two scripts say. */
export function wordOverlap(a: Script, b: Script): number {
  const left = contentWords(a);
  const right = contentWords(b);
  if (left.size === 0 && right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared / (left.size + right.size - shared);
}
