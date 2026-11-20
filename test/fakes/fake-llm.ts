import type {
  LlmClient,
  LlmModelHealth,
  LlmModelRef,
  LlmRequest,
  LlmResult,
  ModelFamily,
} from '../../src/ports/llm.ts';
import { strictJsonSchema } from '../../src/llm/strict-json-schema.ts';
import { readPromptMarker } from '../../src/llm/prompt-markers.ts';
import { parseStructuredOutput } from '../../src/llm/structured-output.ts';

/** An answer, or a function of the request that returns one (a model that reads its prompt). */
type Scripted =
  | { output: unknown | ((request: LlmRequest<unknown>) => unknown); tokensIn?: number; tokensOut?: number }
  | { error: Error };

const FAMILY: Record<LlmModelRef['provider'], ModelFamily> = { groq: 'gpt-oss', gemini: 'gemini' };

/** Every claim ID in a `verify` prompt, as the prompt lists them. */
function claimIdsIn(prompt: string): string[] {
  return [...prompt.matchAll(/"claim_id":\s*"([^"]+)"/g)].map((match) => match[1]!);
}

/**
 * What a well-behaved verifier answers when a test scripts nothing for `verify` or `policy`:
 * every claim supported, no policy finding. Tests about Layer 2 script their own answers.
 */
const PASSING_LAYER2: Partial<Record<LlmRequest<unknown>['purpose'], (request: LlmRequest<unknown>) => unknown>> = {
  verify: (request) => ({
    results: claimIdsIn(request.user).map((claim_id) => ({ claim_id, supported: true, mismatch: 'none', note: '' })),
  }),
  policy: () => ({ violations: [] }),
};

/**
 * Answers each call from a per-purpose queue of outputs or errors; `verify` and `policy` pass
 * by default when nothing is queued. Outputs still go through the request's Zod schema as the
 * real adapters do, so a malformed answer fails like a real one would (LlmError of kind `schema`).
 */
export class FakeLlmClient implements LlmClient {
  readonly calls: LlmRequest<unknown>[] = [];
  readonly #queues = new Map<string, Scripted[]>();
  readonly #standing = new Map<string, (request: LlmRequest<unknown>) => unknown>();
  /** Models reported as not listed / failing by healthCheck. */
  readonly unhealthyModels = new Set<string>();
  /** The model lists each healthCheck call was asked about. */
  readonly healthChecks: LlmModelRef[][] = [];
  /**
   * When true (the default), a `script` answer takes the Structure Template the prompt assigns
   * (`[structure_id:<id>]`), as a well-behaved model would, so tests about other rules need not
   * know which template admission drew. Tests of the rotation rule turn it off.
   */
  followsAssignedStructure = true;

  /** Drops every scripted answer, standing ones included. */
  reset(): void {
    this.#queues.clear();
    this.#standing.clear();
  }

  /** Answers every `purpose` call with `answer(request)` once its queue is empty. */
  answerAlways(purpose: LlmRequest<unknown>['purpose'], answer: (request: LlmRequest<unknown>) => unknown): void {
    this.#standing.set(purpose, answer);
  }

  respond(purpose: LlmRequest<unknown>['purpose'], ...answers: Scripted[]): void {
    this.#queues.set(purpose, [...(this.#queues.get(purpose) ?? []), ...answers]);
  }

  async generateJSON<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    this.calls.push(request as LlmRequest<unknown>);
    // As the real adapters do: a schema strict mode cannot express is a bug, not a model error.
    strictJsonSchema(request.schema);
    const fallback = this.#standing.get(request.purpose) ?? PASSING_LAYER2[request.purpose];
    const next = this.#queues.get(request.purpose)?.shift() ?? (fallback && { output: fallback(request as LlmRequest<unknown>) });
    if (next === undefined) throw new Error(`FakeLlmClient: no scripted answer for ${request.purpose}`);
    if ('error' in next) throw next.error;
    let output = typeof next.output === 'function' ? next.output(request as LlmRequest<unknown>) : next.output;
    if (request.purpose === 'script' && this.followsAssignedStructure) output = withAssignedStructure(output, request.user);
    const tokens = { tokensIn: next.tokensIn ?? 100, tokensOut: next.tokensOut ?? 200, latencyMs: 50 };
    return {
      output: parseStructuredOutput(request.schema, output, tokens),
      provider: request.model.provider,
      model: request.model.model,
      family: FAMILY[request.model.provider],
      ...tokens,
    };
  }

  async healthCheck(models: readonly LlmModelRef[]): Promise<LlmModelHealth[]> {
    this.healthChecks.push([...models]);
    return models.map((model) => {
      const healthy = !this.unhealthyModels.has(model.model);
      return healthy ? { model, listed: true, schemaOk: true } : { model, listed: false, schemaOk: false, error: `${model.model} is not listed` };
    });
  }
}

function withAssignedStructure(output: unknown, prompt: string): unknown {
  const assigned = readPromptMarker(prompt, 'structure_id');
  if (assigned === undefined || typeof output !== 'object' || output === null || !('structure_id' in output)) return output;
  return { ...output, structure_id: assigned };
}
