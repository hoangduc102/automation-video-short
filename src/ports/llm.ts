import type { ZodType } from 'zod';

/** The four purposes recorded in `llm_calls.purpose` (ADR-0002). */
export type LlmPurpose = 'brief' | 'script' | 'verify' | 'policy';

/** Groups models by training lineage for Cross-Family Verification (ADR-0003). */
export type ModelFamily = 'gpt-oss' | 'gemini';

export interface LlmModelRef {
  provider: 'groq' | 'gemini';
  model: string;
}

export interface LlmRequest<T> {
  purpose: LlmPurpose;
  model: LlmModelRef;
  /** Validates the parsed output in code; strict JSON Schema is derived from it where supported. */
  schema: ZodType<T>;
  /** Name sent with the JSON Schema to providers that require one. */
  schemaName: string;
  system: string;
  user: string;
}

export interface LlmResult<T> {
  output: T;
  provider: LlmModelRef['provider'];
  model: string;
  family: ModelFamily;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
}

export interface LlmModelHealth {
  model: LlmModelRef;
  /** Model is listed by the provider. */
  listed: boolean;
  /** A small schema request succeeded. */
  schemaOk: boolean;
  error?: string;
}

/**
 * One structured-output call to one model. Retry, fallback order and verifier selection live
 * in the core, not here. Rejects with LlmError so the core can tell transient from fatal.
 */
export interface LlmClient {
  generateJSON<T>(request: LlmRequest<T>): Promise<LlmResult<T>>;
  healthCheck(models: readonly LlmModelRef[]): Promise<LlmModelHealth[]>;
}

/**
 * - `transient`: rate limit, 5xx, timeout or network; the core backs off and retries.
 * - `schema`: the answer is not valid JSON for the schema (or was cut off); the core feeds the
 *   message back to the model.
 * - `model_unavailable`, `auth`, `other`: retrying the same request cannot help.
 */
export type LlmErrorKind = 'transient' | 'schema' | 'model_unavailable' | 'auth' | 'other';

export interface LlmErrorDetails {
  /** Tokens billed for a call that returned an unusable answer. */
  tokensIn?: number;
  tokensOut?: number;
  latencyMs?: number;
  /** Provider's `retry-after` for a rate-limited call. */
  retryAfterMs?: number;
}

export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  readonly details: LlmErrorDetails;

  constructor(kind: LlmErrorKind, message: string, details: LlmErrorDetails = {}) {
    super(message);
    this.name = 'LlmError';
    this.kind = kind;
    this.details = details;
  }
}
