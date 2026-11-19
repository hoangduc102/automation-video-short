import { beforeAll, describe, expect, it } from 'vitest';
import { GroqLlmClient } from '../../src/adapters/groq-http.ts';
import { cannedBrief, FIXTURE_SNAPSHOT, FIXTURE_TOPIC } from '../../src/dev/fixture.ts';
import { BriefSchema, GeneratedScriptSchema } from '../../src/domain/script.ts';
import { LlmError } from '../../src/ports/llm.ts';

/**
 * Adapter contract test against the real Groq API (spec: secondary suites). Opt-in: runs only
 * with CONTRACT_GROQ=1 and GROQ_API_KEY set in the shell (never read from .env here), e.g.
 * `CONTRACT_GROQ=1 npx vitest run test/contract/groq.test.ts`. GROQ_MODEL picks the model.
 * Each run makes about six requests on the free tier.
 */
const enabled = process.env.CONTRACT_GROQ === '1';
// Trimmed as configuration reads it, so a pasted key with a stray newline still works.
const apiKey = (process.env.GROQ_API_KEY ?? '').trim();
const model = { provider: 'groq' as const, model: process.env.GROQ_MODEL ?? 'openai/gpt-oss-120b' };
const pack = `[snapshot:1] ${FIXTURE_SNAPSHOT.url}\n${FIXTURE_SNAPSHOT.text}`;

describe.skipIf(!enabled)('Groq structured output contract', () => {
  const client = new GroqLlmClient({ apiKey });

  beforeAll(() => {
    // Without a key every request is a 401 and the tests say nothing about the schema.
    if (apiKey === '') throw new Error('CONTRACT_GROQ=1 needs GROQ_API_KEY set in this shell');
  });

  it('returns an Originality Brief under strict JSON Schema, with token usage', async () => {
    const result = await client.generateJSON({
      purpose: 'brief',
      model,
      schema: BriefSchema,
      schemaName: 'originality_brief',
      system: 'Write an Originality Brief as JSON. Use only the Source Pack.',
      user: `Topic: ${FIXTURE_TOPIC.title}\n\nSource Pack:\n${pack}`,
    });

    expect(BriefSchema.parse(result.output)).toEqual(result.output);
    expect(result).toMatchObject({ provider: 'groq', model: model.model, family: 'gpt-oss' });
    expect(result.tokensIn).toBeGreaterThan(0);
    expect(result.tokensOut).toBeGreaterThan(0);
  }, 120_000);

  it('accepts the full script schema in strict mode', async () => {
    // The point is that Groq takes the schema; a Zod rejection of the answer (kind `schema`)
    // is what the pipeline feeds back, so it also counts as the schema being accepted.
    const outcome = await client
      .generateJSON({
        purpose: 'script',
        model,
        schema: GeneratedScriptSchema,
        schemaName: 'short_script',
        system:
          'Write a YouTube Shorts script as JSON (schema_version 1). Every claim cites snapshot_id 1 and quotes ' +
          "the Source Pack verbatim. Give each scene's data as leaves: a dot path such as bars.0.label and its value.",
        user: `Topic: ${FIXTURE_TOPIC.title}\ntarget_seconds: 25\nUse 4 scenes and 55 to 68 spoken words.\nBrief: ${JSON.stringify(cannedBrief())}\n\nSource Pack:\n${pack}`,
      })
      .catch((error: unknown) => error);

    if (outcome instanceof LlmError) expect(outcome.kind).toBe('schema');
    else expect(outcome).toMatchObject({ output: { schema_version: 1 } });
  }, 180_000);

  it('lists the configured model and passes a small schema request', async () => {
    const [health] = await client.healthCheck([model]);

    expect(health).toMatchObject({ listed: true, schemaOk: true });
  }, 120_000);

  it('reports an unknown model as model_unavailable', async () => {
    const failure = await client
      .generateJSON({ purpose: 'brief', model: { provider: 'groq', model: 'openai/no-such-model-4f8e2c' }, schema: BriefSchema, schemaName: 'b', system: 's', user: 'u' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(LlmError);
    expect((failure as LlmError).kind).toBe('model_unavailable');
  }, 60_000);

  it('reports a bad API key as auth', async () => {
    const failure = await new GroqLlmClient({ apiKey: 'gsk_invalid_key_for_contract_test' })
      .generateJSON({ purpose: 'brief', model, schema: BriefSchema, schemaName: 'b', system: 's', user: 'u' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(LlmError);
    expect((failure as LlmError).kind).toBe('auth');
  }, 60_000);
});
