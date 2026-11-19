import { cannedBrief, cannedScript } from '../../dev/fixture.ts';
import { toGeneratedScript } from '../../domain/script.ts';
import type { LlmClient, LlmModelHealth, LlmModelRef, LlmRequest, LlmResult } from '../../ports/llm.ts';

/**
 * Walking-skeleton stand-in for the LLM (ticket 02): returns the fixture's canned brief and
 * script, citing the first `[snapshot:<id>]` and the `[target_seconds:<n>]` given in the
 * prompt. It never calls a provider; ticket 05 replaces it with Groq and Gemini.
 */
export class CannedLlmClient implements LlmClient {
  async generateJSON<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    const output = request.purpose === 'brief' ? cannedBrief() : request.purpose === 'script' ? scriptFor(request.user) : null;
    if (output === null) throw new Error(`CannedLlmClient has no answer for ${request.purpose}`);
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

function scriptFor(prompt: string) {
  const snapshotId = Number(/\[snapshot:(\d+)\]/.exec(prompt)?.[1]);
  const targetSeconds = Number(/\[target_seconds:(\d+)\]/.exec(prompt)?.[1]);
  if (!Number.isInteger(snapshotId) || !Number.isInteger(targetSeconds)) {
    throw new Error('CannedLlmClient needs [snapshot:<id>] and [target_seconds:<n>] in the prompt');
  }
  return toGeneratedScript(cannedScript(snapshotId, targetSeconds));
}
