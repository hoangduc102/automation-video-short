import type { ZodType } from 'zod';
import type { Db } from '../db/database.ts';
import { describeError, type Logger } from '../logging/logger.ts';
import type { Clock } from '../ports/clock.ts';
import { LlmError, type LlmClient, type LlmModelRef, type LlmPurpose, type LlmResult } from '../ports/llm.ts';
import type { ModelPool } from './models.ts';

/** Retries per failure class (plan §7.2): transient errors back off, schema errors are fed back. */
const MAX_TRANSIENT_RETRIES = 3;
const MAX_FEEDBACK_RETRIES = 3;
const BACKOFF_BASE_MS = 2_000;
/**
 * Longest wait inside one run, which holds the Run Lock. A longer `retry-after` (a daily
 * quota, say) cannot clear in time, so the model is given up instead of retried in vain.
 */
const BACKOFF_MAX_MS = 60_000;

/** What a structured-output call needs: the database for `llm_calls`, the port and the run's models. */
export interface LlmContext {
  db: Db;
  llm: LlmClient;
  clock: Clock;
  log: Logger;
  models: ModelPool;
}

export interface Generation<T> {
  purpose: LlmPurpose;
  schema: ZodType<T>;
  /** Name sent with the JSON Schema. */
  schemaName: string;
  prompt: { system: string; user: string };
  /** Models to ask, in order; a provider failure moves on to the next usable one. */
  candidates: readonly LlmModelRef[];
  /**
   * Checks Zod cannot express; each problem is fed back to the model like a schema error.
   * Runs after the call is recorded, so it can read `llm_calls` (Layer 2 finds the generator there).
   */
  problems?: (output: T) => string[] | Promise<string[]>;
}

/** A structured-output call gave up; the message says why and after how many calls. */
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

/** Why one model was left: given up for this call only, or out for the rest of the run. */
type Giveup = { reason: string; down: boolean };

/**
 * One accepted structured-output result for the video, recording every call in `llm_calls`
 * with its attempt number, tokens, latency and outcome (plan §7.2, story 30). Each candidate
 * model in turn gets the plan's budgets:
 *
 * - a transient error backs off (the provider's `retry-after` when longer) up to 3 times;
 * - a schema error, or a problem found by `problems`, is fed back to the model up to 3 times;
 *   when that budget is spent the call fails, since another model is no cure for a bad answer.
 *
 * A provider failure (removed model, rejected key, transient errors past the budget or a
 * `retry-after` too long to wait) takes the model out of the run's pool and moves on to the
 * next candidate (ADR-0003 fallback order); a request the provider refuses for another reason
 * moves on without taking the model out, since it may still serve other calls.
 */
export async function generate<T>(ctx: LlmContext, videoId: string, generation: Generation<T>): Promise<LlmResult<T>> {
  const { purpose } = generation;
  const insert = ctx.db.prepare(
    `INSERT INTO llm_calls (video_id, purpose, provider, model, attempt, tokens_in, tokens_out, latency_ms, ok, error, at)
     VALUES (@videoId, @purpose, @provider, @model, @attempt, @tokensIn, @tokensOut, @latencyMs, @ok, @error, @at)`,
  );
  const reject = ctx.db.prepare(`UPDATE llm_calls SET ok = 0, error = ? WHERE id = ?`);
  const clip = (error: string) => ctx.log.redact(error).slice(0, 2000);
  const calls = { count: 0 };
  const record = (at: string, call: CallRecord): number => {
    calls.count++;
    const row = insert.run({
      videoId,
      purpose,
      attempt: calls.count,
      at,
      ...call,
      ok: call.error === null ? 1 : 0,
      error: call.error === null ? null : clip(call.error),
    });
    return Number(row.lastInsertRowid);
  };

  const giveups: string[] = [];
  for (const model of generation.candidates) {
    if (!ctx.models.isUsable(model)) continue;
    const outcome = await withModel(ctx, generation, model, { record, markRejected: (id, error) => reject.run(clip(error), id), calls });
    if ('result' in outcome) return outcome.result;
    if (outcome.down) ctx.models.markDown(model);
    giveups.push(`${model.model}: ${outcome.reason}`);
  }
  const reason = giveups.length === 0 ? 'no usable model' : `no usable model left (${giveups.join('; ')})`;
  throw new GenerationError(purpose, calls.count, reason);
}

interface Recorder {
  record: (at: string, call: CallRecord) => number;
  markRejected: (id: number, error: string) => void;
  calls: { count: number };
}

/** The budgets of `generate` on one model; throws when the answer itself cannot be fixed. */
async function withModel<T>(
  ctx: LlmContext,
  generation: Generation<T>,
  model: LlmModelRef,
  recorder: Recorder,
): Promise<{ result: LlmResult<T> } | Giveup> {
  const { purpose, schema, schemaName, prompt } = generation;
  let transientRetries = 0;
  let feedbackRetries = 0;
  let feedback: readonly string[] = [];
  for (;;) {
    const at = ctx.clock.now().toISOString();
    const user = feedback.length === 0 ? prompt.user : withFeedback(prompt.user, feedback);
    let result: LlmResult<T>;
    try {
      result = await ctx.llm.generateJSON({ purpose, model, schema, schemaName, system: prompt.system, user });
    } catch (error) {
      const details = error instanceof LlmError ? error.details : {};
      recorder.record(at, {
        ...model,
        tokensIn: details.tokensIn ?? null,
        tokensOut: details.tokensOut ?? null,
        latencyMs: details.latencyMs ?? null,
        error: describeError(error),
      });
      const reason = error instanceof Error ? error.message : String(error);
      if (!(error instanceof LlmError)) throw new GenerationError(purpose, recorder.calls.count, reason, error);
      switch (error.kind) {
        case 'transient': {
          if ((details.retryAfterMs ?? 0) > BACKOFF_MAX_MS) {
            const seconds = Math.ceil(details.retryAfterMs! / 1000);
            return { reason: `${reason} (retry-after ${seconds}s is too long to wait)`, down: true };
          }
          if (transientRetries >= MAX_TRANSIENT_RETRIES) return { reason, down: true };
          transientRetries++;
          await ctx.clock.sleep(backoffMs(transientRetries, details.retryAfterMs));
          continue;
        }
        case 'schema':
          if (feedbackRetries >= MAX_FEEDBACK_RETRIES) throw new GenerationError(purpose, recorder.calls.count, reason, error);
          feedbackRetries++;
          feedback = [reason];
          continue;
        case 'model_unavailable':
        case 'auth':
          return { reason, down: true };
        case 'other':
          return { reason, down: false };
      }
    }
    const id = recorder.record(at, {
      provider: result.provider,
      model: result.model,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      latencyMs: result.latencyMs,
      error: null,
    });
    let problems: string[];
    try {
      problems = (await generation.problems?.(result.output)) ?? [];
    } catch (error) {
      recorder.markRejected(id, `not checked: ${describeError(error)}`);
      throw error;
    }
    if (problems.length === 0) return { result };
    recorder.markRejected(id, `rejected: ${problems.join('; ')}`);
    if (feedbackRetries >= MAX_FEEDBACK_RETRIES) throw new GenerationError(purpose, recorder.calls.count, problems.join('; '));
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
