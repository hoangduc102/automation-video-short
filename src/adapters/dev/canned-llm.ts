import { cannedBrief, cannedScript } from '../../dev/fixture.ts';
import { toGeneratedScript } from '../../domain/script.ts';
import type { LlmClient, LlmModelHealth, LlmModelRef, LlmPurpose, LlmRequest, LlmResult } from '../../ports/llm.ts';

/**
 * Walking-skeleton stand-in for the LLM (ticket 02): returns the fixture's canned brief and
 * script, citing the first `[snapshot:<id>]` and the `[target_seconds:<n>]` given in the
 * prompt, and passes Layer 2 (every claim supported, no policy finding). It never calls a
 * provider; `run-once` uses Groq and Gemini.
 */
export class CannedLlmClient implements LlmClient {
  async generateJSON<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    const output = answerFor(request.purpose, request.user);
    return {
      output: request.schema.parse(output),
      provider: request.model.provider,
      model: request.model.model,
      family: request.model.provider === 'gemini' ? 'gemini' : 'gpt-oss',
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: 0,
    };
  }

  async healthCheck(models: readonly LlmModelRef[]): Promise<LlmModelHealth[]> {
    return models.map((model) => ({ model, listed: true, schemaOk: true }));
  }
}

function answerFor(purpose: LlmPurpose, prompt: string): unknown {
  switch (purpose) {
    case 'brief':
      return cannedBrief();
    case 'script':
      return scriptFor(prompt);
    case 'verify': {
      const claimIds = [...prompt.matchAll(/"claim_id":\s*"([^"]+)"/g)].map((match) => match[1]!);
      return { results: claimIds.map((claim_id) => ({ claim_id, supported: true, mismatch: 'none', note: '' })) };
    }
    case 'policy':
      return { violations: [] };
  }
}

function scriptFor(prompt: string) {
  const snapshotId = Number(/\[snapshot:(\d+)\]/.exec(prompt)?.[1]);
  const targetSeconds = Number(/\[target_seconds:(\d+)\]/.exec(prompt)?.[1]);
  if (!Number.isInteger(snapshotId) || !Number.isInteger(targetSeconds)) {
    throw new Error('CannedLlmClient needs [snapshot:<id>] and [target_seconds:<n>] in the prompt');
  }
  return toGeneratedScript(cannedScript(snapshotId, targetSeconds));
}
