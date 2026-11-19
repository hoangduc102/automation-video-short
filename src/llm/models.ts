import type { CommonConfig } from '../config/config.ts';
import type { LlmModelRef, ModelFamily } from '../ports/llm.ts';

/** The setting each configured model comes from, named in operator alerts. */
export type ModelSetting = 'GROQ_MODEL' | 'LLM_PROVIDER_2_MODEL' | 'GROQ_FALLBACK_MODEL';

export interface ConfiguredModel {
  setting: ModelSetting;
  ref: LlmModelRef;
}

/** Groq serves the `gpt-oss` Model Family, Gemini the `gemini` one (ADR-0003). */
export function familyOf(provider: LlmModelRef['provider']): ModelFamily {
  return provider === 'gemini' ? 'gemini' : 'gpt-oss';
}

export function sameModel(a: LlmModelRef, b: LlmModelRef): boolean {
  return a.provider === b.provider && a.model === b.model;
}

/**
 * The configured models in the generation fallback order of ADR-0003: GROQ_MODEL →
 * LLM_PROVIDER_2_MODEL → GROQ_FALLBACK_MODEL. The same order is the verifier priority list.
 * A model configured twice is kept once, at its first place.
 */
export function configuredModels(llm: CommonConfig['llm']): ConfiguredModel[] {
  const all: ConfiguredModel[] = [
    { setting: 'GROQ_MODEL', ref: { provider: 'groq', model: llm.groqModel } },
    { setting: 'LLM_PROVIDER_2_MODEL', ref: { provider: llm.provider2, model: llm.provider2Model } },
    { setting: 'GROQ_FALLBACK_MODEL', ref: { provider: 'groq', model: llm.groqFallbackModel } },
  ];
  return all.filter((entry, i) => all.findIndex((other) => sameModel(other.ref, entry.ref)) === i);
}

/**
 * The models one run may call, in priority order. The startup health check decides which
 * start usable; a provider failure during the run (a removed model, a revoked key, an outage
 * that outlasted the retries) takes a model out for the rest of the run.
 */
export class ModelPool {
  readonly #models: LlmModelRef[];
  readonly #down: LlmModelRef[] = [];

  constructor(usable: readonly LlmModelRef[]) {
    this.#models = [...usable];
  }

  isUsable(ref: LlmModelRef): boolean {
    return this.#models.some((model) => sameModel(model, ref)) && !this.#down.some((model) => sameModel(model, ref));
  }

  markDown(ref: LlmModelRef): void {
    if (this.isUsable(ref)) this.#down.push(ref);
  }

  /** Brief and script writers, in fallback order. */
  generators(): LlmModelRef[] {
    return this.#models.filter((model) => this.isUsable(model));
  }

  /**
   * Cross-Family Verification (ADR-0003): models of another family first, then other models
   * of the generator's family (shown at Gate 1 as "verifier không độc lập"); never the
   * generator itself.
   */
  verifiersFor(generator: LlmModelRef): LlmModelRef[] {
    const others = this.generators().filter((model) => !sameModel(model, generator));
    const family = familyOf(generator.provider);
    return [
      ...others.filter((model) => familyOf(model.provider) !== family),
      ...others.filter((model) => familyOf(model.provider) === family),
    ];
  }
}
