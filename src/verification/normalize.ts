/**
 * Text as Layer 1 compares it: NFC, typographic quotes, dashes and ellipses folded to ASCII,
 * and every run of whitespace collapsed to one space. For comparison only; stored text keeps
 * what the model or the operator wrote (spec: LLM and verification).
 */
export function normalizeForComparison(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[‘’‚‛′ʼ]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/…/g, '...')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Normalized and lowercased, for case-insensitive matching (numbers, units, policy, hook). */
export function foldForMatching(text: string): string {
  return normalizeForComparison(text).toLowerCase();
}
