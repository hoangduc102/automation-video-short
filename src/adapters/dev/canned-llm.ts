import { cannedBrief, cannedScript } from '../../dev/fixture.ts';
import { toGeneratedScript } from '../../domain/script.ts';
import { readPromptMarker } from '../../llm/prompt-markers.ts';
import type { LlmClient, LlmModelHealth, LlmModelRef, LlmPurpose, LlmRequest, LlmResult } from '../../ports/llm.ts';

/**
 * Walking-skeleton stand-in for the LLM (ticket 02): returns the fixture's canned brief and
 * script, citing the first `[snapshot:<id>]` and the `[target_seconds:<n>]` given in the
 * prompt, with the first allowed `[angle_types:…]` and the assigned `[structure_id:<id>]`,
 * and passes Layer 2 (every claim supported, no policy finding). It never calls a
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
    case 'brief': {
      const allowed = readPromptMarker(prompt, 'angle_types')?.split(',');
      return { ...cannedBrief(), ...(allowed === undefined ? {} : { angle_type: allowed[0] }) };
    }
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
  const snapshotId = Number(readPromptMarker(prompt, 'snapshot'));
  const targetSeconds = Number(readPromptMarker(prompt, 'target_seconds'));
  if (!Number.isInteger(snapshotId) || !Number.isInteger(targetSeconds)) {
    throw new Error('CannedLlmClient needs [snapshot:<id>] and [target_seconds:<n>] in the prompt');
  }
  const script = cannedScript(snapshotId, targetSeconds);
  script.angle_type = readPromptMarker(prompt, 'angle_type') ?? script.angle_type;
  script.structure_id = readPromptMarker(prompt, 'structure_id') ?? script.structure_id;
  return toGeneratedScript(script);
}
