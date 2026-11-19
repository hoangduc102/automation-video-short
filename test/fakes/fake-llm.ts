import type {
  LlmClient,
  LlmModelHealth,
  LlmModelRef,
  LlmRequest,
  LlmResult,
  ModelFamily,
} from '../../src/ports/llm.ts';
import { strictJsonSchema } from '../../src/llm/strict-json-schema.ts';
import { parseStructuredOutput } from '../../src/llm/structured-output.ts';

type Scripted = { output: unknown; tokensIn?: number; tokensOut?: number } | { error: Error };

const FAMILY: Record<LlmModelRef['provider'], ModelFamily> = { groq: 'gpt-oss', gemini: 'gemini' };

/**
 * Answers each call from a per-purpose queue of outputs or errors. Outputs still go through
 * the request's Zod schema as the real adapters do, so a malformed answer fails like a real
 * one would (LlmError of kind `schema`).
 */
export class FakeLlmClient implements LlmClient {
  readonly calls: LlmRequest<unknown>[] = [];
  readonly #queues = new Map<string, Scripted[]>();
  /** Models reported as not listed / failing by healthCheck. */
  readonly unhealthyModels = new Set<string>();

  /** Drops every scripted answer. */
  reset(): void {
    this.#queues.clear();
  }

  respond(purpose: LlmRequest<unknown>['purpose'], ...answers: Scripted[]): void {
    this.#queues.set(purpose, [...(this.#queues.get(purpose) ?? []), ...answers]);
  }

  async generateJSON<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    this.calls.push(request as LlmRequest<unknown>);
    // As the real adapters do: a schema strict mode cannot express is a bug, not a model error.
    strictJsonSchema(request.schema);
    const next = this.#queues.get(request.purpose)?.shift();
    if (next === undefined) throw new Error(`FakeLlmClient: no scripted answer for ${request.purpose}`);
    if ('error' in next) throw next.error;
    const tokens = { tokensIn: next.tokensIn ?? 100, tokensOut: next.tokensOut ?? 200, latencyMs: 50 };
    return {
      output: parseStructuredOutput(request.schema, next.output, tokens),
      provider: request.model.provider,
      model: request.model.model,
      family: FAMILY[request.model.provider],
      ...tokens,
    };
  }

  async healthCheck(models: readonly LlmModelRef[]): Promise<LlmModelHealth[]> {
    return models.map((model) => {
      const healthy = !this.unhealthyModels.has(model.model);
      return { model, listed: healthy, schemaOk: healthy };
    });
  }
}
