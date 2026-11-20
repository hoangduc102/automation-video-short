import { flattenData, type Script } from '../domain/script.ts';
import { normalizeForComparison } from '../verification/normalize.ts';

/** Edit metrics of the script approved at Gate 1 against `script_original_json` (ADR-0010 §4). */
export interface EditMetrics {
  /** Changed core fields over `3 + 2 × scene_count`; the §12.2 MVP gate metric. */
  editRatio: number;
  /** Word-level edit distance over the core fields, divided by their original word count. */
  editWordsRatio: number;
  /** Changed `description`, `tags` and `data` leaf fields. */
  auxEditedFieldsCount: number;
}

/**
 * Core fields are `title`, `hook`, `closing_question` and each scene's narration and headline,
 * compared after NFC, whitespace and punctuation normalization. Words are runs of letters and
 * digits, so a changed punctuation mark is a changed field but no changed word. Scene count is
 * fixed in v1, so scenes pair by position.
 */
export function editMetrics(original: Script, final: Script): EditMetrics {
  const core = (script: Script) => [
    script.title,
    script.hook,
    script.closing_question,
    ...script.scenes.flatMap((scene) => [scene.narration, scene.headline]),
  ];
  const before = core(original);
  const after = core(final);
  const changed = before.filter((text, i) => !same(text, after[i] ?? '')).length;
  const distance = before.reduce((sum, text, i) => sum + wordDistance(wordsOf(text), wordsOf(after[i] ?? '')), 0);
  const originalWords = before.reduce((sum, text) => sum + wordsOf(text).length, 0);

  const tags = (script: Script) => script.tags.map(normalizeForComparison).join(',');
  let aux = (same(original.description, final.description) ? 0 : 1) + (tags(original) === tags(final) ? 0 : 1);
  original.scenes.forEach((scene, i) => {
    const finalLeaves = new Map(flattenData(final.scenes[i]?.data ?? {}).map((leaf) => [leaf.path, String(leaf.value)]));
    for (const leaf of flattenData(scene.data)) {
      const value = finalLeaves.get(leaf.path);
      if (value === undefined || !same(String(leaf.value), value)) aux++;
    }
  });

  return {
    editRatio: changed / before.length,
    editWordsRatio: originalWords === 0 ? 0 : distance / originalWords,
    auxEditedFieldsCount: aux,
  };
}

function same(a: string, b: string): boolean {
  return normalizeForComparison(a) === normalizeForComparison(b);
}

function wordsOf(text: string): string[] {
  return normalizeForComparison(text).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Levenshtein distance over words: insertions, deletions and substitutions. */
function wordDistance(a: readonly string[], b: readonly string[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length]!;
}
