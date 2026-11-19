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

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
/** A full script stays well under this; a hung connection does not. */
const TIMEOUT_MS = 120_000;
/** Largest page `models.list` allows (docs/research/gemini-provider2.md Q3). */
const LIST_PAGE_SIZE = 1000;
/** Finish reasons of a complete answer; anything else (safety, recitation, …) is a refusal. */
const COMPLETE = new Set(['STOP', undefined]);

export interface GeminiLlmClientOptions {
  apiKey: string;
  fetch?: typeof fetch;
}

interface GenerateContentResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

interface ModelsPage {
  models?: { name?: string; baseModelId?: string }[];
  nextPageToken?: string;
}

/**
 * Gemini API `generateContent` with strict structured output (`responseMimeType:
 * application/json` plus `responseJsonSchema`, constrained decoding; ADR-0003 and
 * docs/research/gemini-provider2.md Q2) for the `gemini` Model Family. The JSON Schema is the
 * same strict one sent to Groq, and the answer is validated by the request's Zod schema.
 * HTTP failures map to LlmError kinds as the Groq adapter does. Prompts carry only public
 * source text and scripts, never secrets (ADR-0003 free-tier data use).
 */
export class GeminiLlmClient implements LlmClient {
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;

  constructor(options: GeminiLlmClientOptions) {
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  async generateJSON<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    if (request.model.provider !== 'gemini') {
      throw new LlmError('model_unavailable', `${request.model.provider}/${request.model.model} is not a Gemini model`);
    }
    const body = {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [{ role: 'user', parts: [{ text: request.user }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: strictJsonSchema(request.schema) },
    };
    const started = performance.now();
    const response = await this.#send('POST', `/models/${encodeURIComponent(request.model.model)}:generateContent`, body);
    const latencyMs = Math.round(performance.now() - started);
    const answer = (await readJson(response, latencyMs)) as GenerateContentResponse;
    const usage = answer.usageMetadata;
    const details: LlmErrorDetails = {
      tokensIn: usage?.promptTokenCount ?? 0,
      // Thinking tokens are billed as output.
      tokensOut: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
      latencyMs,
    };
    const candidate = answer.candidates?.[0];
    if (candidate === undefined) {
      const reason = answer.promptFeedback?.blockReason;
      throw new LlmError('other', `Gemini returned no answer${reason === undefined ? '' : ` (prompt blocked: ${reason})`}`, details);
    }
    if (candidate.finishReason === 'MAX_TOKENS') {
      throw new LlmError('schema', 'the answer was cut off at the output token limit; give a shorter answer', details);
    }
    if (!COMPLETE.has(candidate.finishReason)) {
      throw new LlmError('other', `Gemini stopped the answer: ${candidate.finishReason}`, details);
    }
    const text = (candidate.content?.parts ?? [])
      .filter((part) => part.thought !== true && typeof part.text === 'string')
      .map((part) => part.text)
      .join('');
    if (text.trim() === '') throw new LlmError('schema', 'the answer was empty', details);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new LlmError('schema', 'the answer is not valid JSON', details);
    }
    return {
      output: parseStructuredOutput(request.schema, parsed, details),
      provider: 'gemini',
      model: request.model.model,
      family: 'gemini',
      tokensIn: details.tokensIn!,
      tokensOut: details.tokensOut!,
      latencyMs,
    };
  }

  /** Lists the models (`GET /v1beta/models`) and fires one small strict-schema request per listed model. */
  async healthCheck(models: readonly LlmModelRef[]): Promise<LlmModelHealth[]> {
    let listed: Set<string>;
    try {
      listed = await this.#listModels();
    } catch (error) {
      return models.map((model) => ({ model, listed: false, schemaOk: false, error: messageOf(error) }));
    }
    const results: LlmModelHealth[] = [];
    for (const model of models) {
      if (model.provider !== 'gemini' || !listed.has(model.model)) {
        results.push({ model, listed: false, schemaOk: false, error: `${model.model} is not listed by Gemini` });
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

  /** Model IDs without the `models/` prefix, across every page. */
  async #listModels(): Promise<Set<string>> {
    const ids = new Set<string>();
    let pageToken: string | undefined;
    do {
      const query = new URLSearchParams({ pageSize: String(LIST_PAGE_SIZE) });
      if (pageToken !== undefined) query.set('pageToken', pageToken);
      const page = (await readJson(await this.#send('GET', `/models?${query}`), 0)) as ModelsPage;
      for (const model of page.models ?? []) {
        if (typeof model.name === 'string') ids.add(model.name.replace(/^models\//, ''));
        if (typeof model.baseModelId === 'string') ids.add(model.baseModelId);
      }
      pageToken = page.nextPageToken || undefined;
    } while (pageToken !== undefined);
    return ids;
  }

  async #send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
    let response: Response;
    try {
      response = await this.#fetch(`${BASE_URL}${path}`, {
        method,
        // The key goes in a header, never in the URL, so it cannot leak into a logged URL.
        headers: {
          'x-goog-api-key': this.#apiKey,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new LlmError('transient', `request to Gemini failed: ${messageOf(error)}`);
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
    throw new LlmError('transient', `Gemini answered HTTP ${response.status} with a body that is not JSON`, { latencyMs });
  }
}

interface GoogleError {
  error?: {
    message?: unknown;
    status?: unknown;
    details?: { '@type'?: unknown; reason?: unknown; retryDelay?: unknown }[];
  };
}

/** Maps a Gemini error response (google.rpc.Status) to an LlmError kind. */
async function httpError(response: Response): Promise<LlmError> {
  const { status } = response;
  let rpcStatus: string | undefined;
  let message = '';
  let reasons: string[] = [];
  let retryDelay: string | undefined;
  try {
    const body = (await response.json()) as GoogleError;
    if (typeof body.error?.status === 'string') rpcStatus = body.error.status;
    if (typeof body.error?.message === 'string') message = body.error.message;
    const details = Array.isArray(body.error?.details) ? body.error.details : [];
    reasons = details.flatMap((detail) => (typeof detail.reason === 'string' ? [detail.reason] : []));
    retryDelay = details.map((detail) => detail.retryDelay).find((delay): delay is string => typeof delay === 'string');
  } catch {
    // Not JSON (a proxy page, say): the status alone decides.
  }
  const text = `Gemini HTTP ${status}${rpcStatus === undefined ? '' : ` ${rpcStatus}`}${message === '' ? '' : `: ${message.slice(0, 500)}`}`;
  if (status === 429) return new LlmError('transient', text, retryAfter(response, retryDelay));
  if (status >= 500) return new LlmError('transient', text);
  if (status === 401 || status === 403 || reasons.includes('API_KEY_INVALID')) return new LlmError('auth', text);
  if (status === 404) return new LlmError('model_unavailable', text);
  return new LlmError('other', text);
}

/** `retry-after` header, else the RetryInfo `retryDelay` such as "17s". */
function retryAfter(response: Response, retryDelay: string | undefined): LlmErrorDetails {
  const header = Number(response.headers.get('retry-after'));
  const seconds = Number.isFinite(header) && header > 0 ? header : Number(/^(\d+(?:\.\d+)?)s$/.exec(retryDelay ?? '')?.[1]);
  return Number.isFinite(seconds) && seconds > 0 ? { retryAfterMs: Math.ceil(seconds * 1000) } : {};
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
