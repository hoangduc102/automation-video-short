import type { ZodType } from 'zod';
import { describeError } from '../logging/logger.ts';
import { LlmError, type LlmPurpose, type LlmResult } from '../ports/llm.ts';
import type { PipelineContext } from './context.ts';

/** Retries per failure class (plan §7.2): transient errors back off, schema errors are fed back. */
const MAX_TRANSIENT_RETRIES = 3;
const MAX_FEEDBACK_RETRIES = 3;
const BACKOFF_BASE_MS = 2_000;
/**
 * Longest wait inside one run, which holds the Run Lock. A longer `retry-after` (a daily
 * quota, say) cannot clear in time, so the call gives up instead of retrying in vain.
 */
const BACKOFF_MAX_MS = 60_000;

export interface Generation<T> {
  purpose: LlmPurpose;
  schema: ZodType<T>;
  /** Name sent with the JSON Schema. */
  schemaName: string;
  prompt: { system: string; user: string };
  /** Checks Zod cannot express; each problem is fed back to the model like a schema error. */
  problems?: (output: T) => string[];
}

/** Brief or script generation gave up; the message says why and after how many calls. */
export class GenerationError extends Error {
  constructor(purpose: LlmPurpose, calls: number, reason: string, cause?: unknown) {
    super(`${purpose} generation failed after ${calls} call${calls === 1 ? '' : 's'}: ${reason}`, { cause });
    this.name = 'GenerationError';
  }
}

interface CallRecord {
  provider: string;
  model: string;
  tokensIn: number | null;
  tokensOut: number | null;
  latencyMs: number | null;
  /** Null when the answer was accepted. */
  error: string | null;
}

/**
 * One structured-output result from GROQ_MODEL for the video, recording every call in
 * `llm_calls` with its attempt number, tokens, latency and outcome (plan §7.2, story 30):
 *
 * - a transient error backs off (the provider's `retry-after` when longer) up to 3 times;
 * - a schema error, or a problem found by `problems`, is fed back to the model up to 3 times;
 * - any other error, a `retry-after` beyond the backoff ceiling, or a spent budget throws a
 *   GenerationError.
 *
 * The two budgets are separate, so a rate limit never uses up a chance to fix the answer.
 */
export async function generate<T>(ctx: PipelineContext, videoId: string, generation: Generation<T>): Promise<LlmResult<T>> {
  const { purpose, schema, schemaName, prompt } = generation;
  const model = { provider: 'groq' as const, model: ctx.config.llm.groqModel };
  const insert = ctx.db.prepare(
    `INSERT INTO llm_calls (video_id, purpose, provider, model, attempt, tokens_in, tokens_out, latency_ms, ok, error, at)
     VALUES (@videoId, @purpose, @provider, @model, @attempt, @tokensIn, @tokensOut, @latencyMs, @ok, @error, @at)`,
  );
  const record = (attempt: number, at: string, call: CallRecord) =>
    insert.run({
      videoId,
      purpose,
      attempt,
      at,
      ...call,
      ok: call.error === null ? 1 : 0,
      error: call.error === null ? null : ctx.log.redact(call.error).slice(0, 2000),
    });
  let transientRetries = 0;
  let feedbackRetries = 0;
  let feedback: readonly string[] = [];
  for (let attempt = 1; ; attempt++) {
    const at = ctx.ports.clock.now().toISOString();
    const user = feedback.length === 0 ? prompt.user : withFeedback(prompt.user, feedback);
    let result: LlmResult<T>;
    try {
      result = await ctx.ports.llm.generateJSON({ purpose, model, schema, schemaName, system: prompt.system, user });
    } catch (error) {
      const details = error instanceof LlmError ? error.details : {};
      record(attempt, at, {
        ...model,
        tokensIn: details.tokensIn ?? null,
        tokensOut: details.tokensOut ?? null,
        latencyMs: details.latencyMs ?? null,
        error: describeError(error),
      });
      const reason = error instanceof Error ? error.message : String(error);
      const kind = error instanceof LlmError ? error.kind : 'other';
      if (kind === 'transient' && transientRetries < MAX_TRANSIENT_RETRIES) {
        if ((details.retryAfterMs ?? 0) > BACKOFF_MAX_MS) {
          const seconds = Math.ceil(details.retryAfterMs! / 1000);
          throw new GenerationError(purpose, attempt, `${reason} (retry-after ${seconds}s is too long to wait)`, error);
        }
        transientRetries++;
        await ctx.ports.clock.sleep(backoffMs(transientRetries, details.retryAfterMs));
        continue;
      }
      if (kind === 'schema' && feedbackRetries < MAX_FEEDBACK_RETRIES) {
        feedbackRetries++;
        feedback = [reason];
        continue;
      }
      throw new GenerationError(purpose, attempt, reason, error);
    }
    const problems = generation.problems?.(result.output) ?? [];
    record(attempt, at, {
      provider: result.provider,
      model: result.model,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      latencyMs: result.latencyMs,
      error: problems.length === 0 ? null : `rejected: ${problems.join('; ')}`,
    });
    if (problems.length === 0) return result;
    if (feedbackRetries >= MAX_FEEDBACK_RETRIES) throw new GenerationError(purpose, attempt, problems.join('; '));
    feedbackRetries++;
    feedback = problems;
  }
}

function backoffMs(retry: number, retryAfterMs: number | undefined): number {
  return Math.max(retryAfterMs ?? 0, BACKOFF_BASE_MS * 2 ** (retry - 1));
}

function withFeedback(user: string, problems: readonly string[]): string {
  return `${user}\n\nYour previous answer was rejected:\n${problems.map((problem) => `- ${problem}`).join('\n')}\nReturn a corrected answer.`;
}
