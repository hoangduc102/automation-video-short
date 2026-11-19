import type { Db } from '../db/database.ts';
import type { Script } from '../domain/script.ts';
import type { SourcePackEntry } from '../domain/source-pack.ts';
import type { LlmModelRef, LlmPurpose } from '../ports/llm.ts';
import {
  claimIdSetProblems,
  policyPrompt,
  PolicyAnswerSchema,
  policyViolationProblems,
  unsupportedClaimProblems,
  verifyPrompt,
  VerifyAnswerSchema,
} from '../verification/layer2.ts';
import type { VerificationProblem } from '../verification/problem.ts';
import { generate, type LlmContext } from './generation.ts';
import { familyOf, sameModel } from './models.ts';

/** No model other than the generator can verify the script: the video fails closed (story 40). */
export class NoVerifierError extends Error {
  constructor(generator: LlmModelRef) {
    super(`no verifier available: no usable model other than the generator ${generator.model}`);
    this.name = 'NoVerifierError';
  }
}

/**
 * Layer 2 of a script that passed the Layer 1 Check (ADR-0003 §3): one `verify` call on all
 * claims, then one `policy` call on the whole script, on a verifier chosen by Cross-Family
 * Verification against the generator found in `llm_calls`. A `verify` answer that does not
 * cover exactly the claim IDs sent is a failed attempt, fed back up to 3 times. Returns the
 * unsupported claims and policy findings, empty when the script passes.
 */
export async function checkLayer2(
  ctx: LlmContext,
  videoId: string,
  script: Script,
  pack: readonly SourcePackEntry[],
): Promise<VerificationProblem[]> {
  const generator = acceptedCalls(ctx.db, videoId, 'script')[0];
  if (generator === undefined) throw new Error(`video ${videoId} has no accepted script call; Layer 2 cannot pick a verifier`);
  const candidates = () => {
    const verifiers = ctx.models.verifiersFor(generator.ref);
    if (verifiers.length === 0) throw new NoVerifierError(generator.ref);
    return verifiers;
  };
  const sent = script.claims.map((claim) => claim.id);
  const verify = await generate(ctx, videoId, {
    purpose: 'verify',
    schema: VerifyAnswerSchema,
    schemaName: 'claim_verification',
    prompt: verifyPrompt(script, pack),
    candidates: candidates(),
    problems: (answer) => claimIdSetProblems(answer, sent),
  });
  const policy = await generate(ctx, videoId, {
    purpose: 'policy',
    schema: PolicyAnswerSchema,
    schemaName: 'policy_screen',
    prompt: policyPrompt(script),
    candidates: candidates(),
  });
  return [...unsupportedClaimProblems(script, verify.output), ...policyViolationProblems(policy.output)];
}

export interface Layer2Models {
  /** The model that wrote the current script; null before any script was accepted. */
  generator: string | null;
  /** The models whose `verify` and `policy` answers were accepted for it. */
  verifiers: string[];
  /** False when a verifier shares the generator's Model Family ("verifier không độc lập"). */
  independent: boolean;
}

/** Who wrote and who checked the current script, derived from `llm_calls` (ADR-0003 §2). */
export function layer2ModelsOf(db: Db, videoId: string): Layer2Models {
  const generator = acceptedCalls(db, videoId, 'script')[0];
  if (generator === undefined) return { generator: null, verifiers: [], independent: false };
  const verifiers: LlmModelRef[] = [];
  for (const purpose of ['verify', 'policy'] as const) {
    const call = acceptedCalls(db, videoId, purpose).find((candidate) => candidate.id > generator.id);
    if (call !== undefined && !verifiers.some((model) => sameModel(model, call.ref))) verifiers.push(call.ref);
  }
  const family = familyOf(generator.ref.provider);
  return {
    generator: generator.ref.model,
    verifiers: verifiers.map((model) => model.model),
    independent: verifiers.length > 0 && verifiers.every((model) => familyOf(model.provider) !== family),
  };
}

/** Accepted calls of one purpose for the video, newest first. */
function acceptedCalls(db: Db, videoId: string, purpose: LlmPurpose): { id: number; ref: LlmModelRef }[] {
  const rows = db
    .prepare(`SELECT id, provider, model FROM llm_calls WHERE video_id = ? AND purpose = ? AND ok = 1 ORDER BY id DESC`)
    .all(videoId, purpose) as { id: number; provider: LlmModelRef['provider']; model: string }[];
  return rows.map((row) => ({ id: row.id, ref: { provider: row.provider, model: row.model } }));
}
