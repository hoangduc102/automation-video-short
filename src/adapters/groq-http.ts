import { z } from 'zod';
import { strictJsonSchema } from '../llm/strict-json-schema.ts';
import { parseStructuredOutput } from '../llm/structured-output.ts';
import {
  LlmError,
  type LlmClient,
  type LlmErrorDetails,
  type LlmModelHealth,
  type LlmModelRef,
  type LlmRequest,
  type LlmResult,
} from '../ports/llm.ts';

const BASE_URL = 'https://api.groq.com/openai/v1';
/** A full script with reasoning stays well under this; a hung connection does not. */
const TIMEOUT_MS = 120_000;
/** Groq answers 498 when flex-tier capacity is exceeded; it clears on retry like a 503. */
const CAPACITY_EXCEEDED = 498;
const MODEL_GONE_CODES = new Set(['model_not_found', 'model_decommissioned']);

export interface GroqLlmClientOptions {
  apiKey: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}

interface ChatCompletion {
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * Groq's OpenAI-compatible chat completions with strict structured output
 * (`response_format.json_schema.strict = true`, docs/research/groq-limits.md §3.1) for the
 * `gpt-oss` Model Family. The JSON Schema is derived from the request's Zod schema, and the
 * answer is validated by that same Zod schema. HTTP failures map to LlmError kinds so the core
 * can tell a rate limit (back off) from a bad answer (feed back) from a dead key (stop).
 */
export class GroqLlmClient implements LlmClient {
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #baseUrl: string;

  constructor(options: GroqLlmClientOptions) {
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#baseUrl = options.baseUrl ?? BASE_URL;
  }

  async generateJSON<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    if (request.model.provider !== 'groq') {
      throw new LlmError('model_unavailable', `${request.model.provider}/${request.model.model} is not a Groq model`);
    }
    const body = {
      model: request.model.model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.user },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: request.schemaName, strict: true, schema: strictJsonSchema(request.schema) },
      },
    };
    const started = performance.now();
    const response = await this.#send('POST', '/chat/completions', body);
    const latencyMs = Math.round(performance.now() - started);
    const completion = (await readJson(response, latencyMs)) as ChatCompletion;
    const details: LlmErrorDetails = {
      tokensIn: completion.usage?.prompt_tokens ?? 0,
      tokensOut: completion.usage?.completion_tokens ?? 0,
      latencyMs,
    };
    const choice = completion.choices?.[0];
    if (choice?.finish_reason === 'length') {
      throw new LlmError('schema', 'the answer was cut off at the output token limit; give a shorter answer', details);
    }
    const content = choice?.message?.content;
    if (typeof content !== 'string' || content.trim() === '') throw new LlmError('schema', 'the answer was empty', details);
    let answer: unknown;
    try {
      answer = JSON.parse(content);
    } catch {
      throw new LlmError('schema', 'the answer is not valid JSON', details);
    }
    return {
      output: parseStructuredOutput(request.schema, answer, details),
      provider: 'groq',
      model: request.model.model,
      family: 'gpt-oss',
      tokensIn: details.tokensIn!,
      tokensOut: details.tokensOut!,
      latencyMs,
    };
  }

  /** Lists the models (`GET /models`) and fires one small strict-schema request per listed model. */
  async healthCheck(models: readonly LlmModelRef[]): Promise<LlmModelHealth[]> {
    let listed: Set<string>;
    try {
      const response = await this.#send('GET', '/models');
      const page = (await readJson(response, 0)) as { data?: { id?: string }[] };
      listed = new Set((page.data ?? []).flatMap((model) => (typeof model.id === 'string' ? [model.id] : [])));
    } catch (error) {
      return models.map((model) => ({ model, listed: false, schemaOk: false, error: messageOf(error) }));
    }
    const results: LlmModelHealth[] = [];
    for (const model of models) {
      if (model.provider !== 'groq' || !listed.has(model.model)) {
        results.push({ model, listed: false, schemaOk: false, error: `${model.model} is not listed by Groq` });
        continue;
      }
      try {
        await this.generateJSON({
          purpose: 'verify',
          model,
          schema: HEALTH_SCHEMA,
          schemaName: 'health_check',
          system: 'Answer with JSON only.',
          user: 'Return {"ok": true}.',
        });
        results.push({ model, listed: true, schemaOk: true });
      } catch (error) {
        results.push({ model, listed: true, schemaOk: false, error: messageOf(error) });
      }
    }
    return results;
  }

  async #send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new LlmError('transient', `request to Groq failed: ${messageOf(error)}`);
    }
    if (!response.ok) throw await httpError(response);
    return response;
  }
}

const HEALTH_SCHEMA = z.object({ ok: z.boolean() });

async function readJson(response: Response, latencyMs: number): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new LlmError('transient', `Groq answered HTTP ${response.status} with a body that is not JSON`, { latencyMs });
  }
}

/** Maps a Groq error response to an LlmError kind (docs/research/groq-limits.md §5). */
async function httpError(response: Response): Promise<LlmError> {
  const { status } = response;
  let code: string | undefined;
  let message = '';
  try {
    const body = (await response.json()) as { error?: { code?: unknown; message?: unknown } };
    if (typeof body.error?.code === 'string') code = body.error.code;
    if (typeof body.error?.message === 'string') message = body.error.message;
  } catch {
    // Not JSON (a proxy page, say): the status alone decides.
  }
  const text = `Groq HTTP ${status}${code === undefined ? '' : ` ${code}`}${message === '' ? '' : `: ${message.slice(0, 500)}`}`;
  if (status === 429) return new LlmError('transient', text, retryAfter(response));
  if (status >= 500 || status === CAPACITY_EXCEEDED) return new LlmError('transient', text);
  if (status === 401 || status === 403) return new LlmError('auth', text);
  if (status === 404 || (code !== undefined && MODEL_GONE_CODES.has(code))) return new LlmError('model_unavailable', text);
  // Strict decoding produced output the server could not validate against the schema.
  if (code === 'json_validate_failed') return new LlmError('schema', text);
  return new LlmError('other', text);
}

function retryAfter(response: Response): LlmErrorDetails {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? { retryAfterMs: Math.ceil(seconds * 1000) } : {};
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
