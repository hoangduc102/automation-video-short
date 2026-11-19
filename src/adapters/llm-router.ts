import type { LlmClient, LlmModelHealth, LlmModelRef, LlmRequest, LlmResult } from '../ports/llm.ts';

/**
 * The one LlmClient the core sees, sending each request to the adapter of its model's
 * provider (Groq or Gemini, ADR-0003). Fallback and verifier choice stay in the core.
 */
export class ProviderRouterLlmClient implements LlmClient {
  readonly #clients: Record<LlmModelRef['provider'], LlmClient>;

  constructor(clients: Record<LlmModelRef['provider'], LlmClient>) {
    this.#clients = clients;
  }

  generateJSON<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    return this.#clients[request.model.provider].generateJSON(request);
  }

  /** Checks each provider's models with that provider, keeping the order asked for. */
  async healthCheck(models: readonly LlmModelRef[]): Promise<LlmModelHealth[]> {
    const providers = [...new Set(models.map((model) => model.provider))];
    const results = (
      await Promise.all(providers.map((provider) => this.#clients[provider].healthCheck(models.filter((model) => model.provider === provider))))
    ).flat();
    return models.map(
      (model) =>
        results.find((result) => result.model.provider === model.provider && result.model.model === model.model) ?? {
          model,
          listed: false,
          schemaOk: false,
          error: 'no health result',
        },
    );
  }
}
