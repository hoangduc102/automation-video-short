import { z } from 'zod';
import type { Script } from '../domain/script.ts';
import type { SourcePackEntry } from '../domain/source-pack.ts';
import { normalizeForComparison } from './normalize.ts';
import type { VerificationProblem } from './problem.ts';

/**
 * Layer 2 of verification (plan §7.5, §7.6, ADR-0003 §3): exactly two batched LLM calls after
 * the Layer 1 Check passes. This module holds the pure part shared by `pipeline` and
 * `approver`: the answer schemas, the prompts and what an answer means. Calling a model is
 * left to the caller.
 */

/** Characters of snapshot text sent on each side of a quote, so the verifier sees its context. */
const CONTEXT_CHARS = 300;

export const VerifyAnswerSchema = z.object({
  results: z.array(
    z.object({
      claim_id: z.string(),
      supported: z.boolean(),
      mismatch: z.enum(['none', 'metric', 'period', 'unit', 'subject']),
      note: z.string(),
    }),
  ),
});
export type VerifyAnswer = z.infer<typeof VerifyAnswerSchema>;

export const POLICY_CATEGORIES = [
  'financial_advice',
  'medical_advice',
  'legal_advice',
  'guaranteed_outcome',
  'unsupported_attribution',
  'misleading_hook',
] as const;

export const POLICY_FIELDS = ['title', 'hook', 'narration', 'closing_question', 'description', 'tags'] as const;

export const PolicyAnswerSchema = z.object({
  violations: z.array(
    z.object({
      category: z.enum(POLICY_CATEGORIES),
      field: z.enum(POLICY_FIELDS),
      excerpt: z.string(),
      note: z.string(),
    }),
  ),
});
export type PolicyAnswer = z.infer<typeof PolicyAnswerSchema>;

/** The `verify` prompt: every claim with its quote and the snapshot text around it. */
export function verifyPrompt(script: Script, pack: readonly SourcePackEntry[]): { system: string; user: string } {
  const snapshots = new Map(pack.map((entry) => [entry.id, entry]));
  const claims = script.claims.map((claim) => {
    const snapshot = snapshots.get(claim.snapshot_id);
    return {
      claim_id: claim.id,
      type: claim.type,
      text: claim.text,
      value: claim.value,
      unit: claim.unit,
      metric: claim.metric,
      period: claim.period,
      source_url: snapshot?.url ?? null,
      source_quote: claim.source_quote,
      source_context: snapshot === undefined ? null : contextOf(snapshot.text, claim.source_quote),
    };
  });
  return {
    system:
      'You check claims of a YouTube Shorts script against their sources. For every claim, decide whether its ' +
      'source_quote, read in its source_context, supports exactly this claim: the same subject, the same metric ' +
      '(marketing spend is not revenue), the same period and the same unit. Answer one result per claim_id, each ' +
      'claim_id exactly once. mismatch names the first thing that differs, or none. A qualitative claim that a ' +
      'company or person acted with an intent (for example deliberately manipulating buyers) is supported only ' +
      'when the source states that intent explicitly; otherwise mark it unsupported with mismatch subject. ' +
      'Explain any unsupported claim in note.',
    user: `Claims:\n${JSON.stringify({ claims }, null, 2)}`,
  };
}

/** The `policy` prompt: everything the viewer reads or hears, with the sourced claims for reference. */
export function policyPrompt(script: Script): { system: string; user: string } {
  const content = {
    title: script.title,
    hook: script.hook,
    narration: script.scenes.map((scene) => scene.narration),
    closing_question: script.closing_question,
    description: script.description,
    tags: script.tags,
    sourced_claims: script.claims.map((claim) => ({ text: claim.text, source_quote: claim.source_quote })),
  };
  return {
    system:
      'You screen a YouTube Shorts script about business strategy and consumer psychology before a human reviews ' +
      'it. Report every passage that gives financial, investment, medical or legal advice; promises or guarantees ' +
      'an outcome; attributes intent or wrongdoing to a named company or person without a sourced claim saying so; ' +
      'or is a title or hook the narration does not deliver on. Explaining how pricing or psychology works is not ' +
      'advice. Quote the passage in excerpt. Answer with an empty list when nothing needs changing.',
    user: `Script:\n${JSON.stringify(content, null, 2)}`,
  };
}

/** A `verify` answer must cover exactly the claim IDs sent: none missing, none twice, none unknown. */
export function claimIdSetProblems(answer: VerifyAnswer, sent: readonly string[]): string[] {
  const expected = new Set(sent);
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  const unknown = new Set<string>();
  for (const { claim_id } of answer.results) {
    if (!expected.has(claim_id)) unknown.add(claim_id);
    else if (seen.has(claim_id)) duplicate.add(claim_id);
    seen.add(claim_id);
  }
  const missing = sent.filter((id) => !seen.has(id));
  const problems: string[] = [];
  if (missing.length > 0) problems.push(`results are missing claim_id ${missing.join(', ')}`);
  if (duplicate.size > 0) problems.push(`results repeat claim_id ${[...duplicate].join(', ')}`);
  if (unknown.size > 0) problems.push(`results have unknown claim_id ${[...unknown].join(', ')}; answer only for the claims sent`);
  return problems;
}

/** Claims the verifier did not find supported, as problems fed back to the scriptwriter. */
export function unsupportedClaimProblems(script: Script, answer: VerifyAnswer): VerificationProblem[] {
  return answer.results
    .filter((result) => !result.supported)
    .map((result) => {
      const index = script.claims.findIndex((claim) => claim.id === result.claim_id);
      const why = result.note.trim() === '' ? '' : `: ${result.note.trim()}`;
      return {
        path: ['claims', index],
        message:
          `claim ${result.claim_id} is not supported by its source_quote (mismatch: ${result.mismatch})${why}; ` +
          'rewrite the claim to say only what the quote says, make it conditional, or drop it',
      };
    });
}

/** Policy findings, as problems fed back to the scriptwriter. */
export function policyViolationProblems(answer: PolicyAnswer): VerificationProblem[] {
  return answer.violations.map((violation) => {
    const why = violation.note.trim() === '' ? '' : ` (${violation.note.trim()})`;
    return {
      path: [violation.field],
      message: `policy ${violation.category}: "${violation.excerpt}"${why}; rewrite it`,
    };
  });
}

/** The normalized snapshot text around the quote; the whole start when the quote is not found. */
function contextOf(text: string, quote: string): string {
  const normalized = normalizeForComparison(text);
  const needle = normalizeForComparison(quote);
  const at = normalized.indexOf(needle);
  if (at < 0) return normalized.slice(0, 2 * CONTEXT_CHARS);
  return normalized.slice(Math.max(0, at - CONTEXT_CHARS), at + needle.length + CONTEXT_CHARS);
}
