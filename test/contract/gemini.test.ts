import { beforeAll, describe, expect, it } from 'vitest';
import { GeminiLlmClient } from '../../src/adapters/gemini-http.ts';
import { cannedBrief, cannedScript, FIXTURE_SNAPSHOT, FIXTURE_TOPIC } from '../../src/dev/fixture.ts';
import { BriefSchema, GeneratedScriptSchema, ScriptSchema } from '../../src/domain/script.ts';
import { LlmError } from '../../src/ports/llm.ts';
import { policyPrompt, PolicyAnswerSchema, verifyPrompt, VerifyAnswerSchema } from '../../src/verification/layer2.ts';

/**
 * Adapter contract test against the real Gemini API (spec: secondary suites). Opt-in: runs
 * only with CONTRACT_GEMINI=1 and LLM_PROVIDER_2_KEY set in the shell (never read from .env
 * here), e.g. `CONTRACT_GEMINI=1 npx vitest run test/contract/gemini.test.ts`.
 * LLM_PROVIDER_2_MODEL picks the model. Each run makes about seven requests on the free tier.
 */
const enabled = process.env.CONTRACT_GEMINI === '1';
// Trimmed as configuration reads it, so a pasted key with a stray newline still works.
const apiKey = (process.env.LLM_PROVIDER_2_KEY ?? '').trim();
const model = { provider: 'gemini' as const, model: process.env.LLM_PROVIDER_2_MODEL ?? 'gemini-3.5-flash-lite' };
const pack = [{ id: 1, url: FIXTURE_SNAPSHOT.url, text: FIXTURE_SNAPSHOT.text }];

describe.skipIf(!enabled)('Gemini structured output contract', () => {
  const client = new GeminiLlmClient({ apiKey });

  beforeAll(() => {
    // Without a key every request is refused and the tests say nothing about the schema.
    if (apiKey === '') throw new Error('CONTRACT_GEMINI=1 needs LLM_PROVIDER_2_KEY set in this shell');
  });

  it('returns an Originality Brief under strict JSON Schema, with token usage', async () => {
    const result = await client.generateJSON({
      purpose: 'brief',
      model,
      schema: BriefSchema,
      schemaName: 'originality_brief',
      system: 'Write an Originality Brief as JSON. Use only the Source Pack.',
      user: `Topic: ${FIXTURE_TOPIC.title}\n\nSource Pack:\n[snapshot:1] ${FIXTURE_SNAPSHOT.url}\n${FIXTURE_SNAPSHOT.text}`,
    });

    expect(BriefSchema.parse(result.output)).toEqual(result.output);
    expect(result).toMatchObject({ provider: 'gemini', model: model.model, family: 'gemini' });
    expect(result.tokensIn).toBeGreaterThan(0);
    expect(result.tokensOut).toBeGreaterThan(0);
  }, 120_000);

  it('accepts the full script schema', async () => {
    // A Zod rejection of the answer (kind `schema`) still shows Gemini took the schema.
    const outcome = await client
      .generateJSON({
        purpose: 'script',
        model,
        schema: GeneratedScriptSchema,
        schemaName: 'short_script',
        system: 'Write a YouTube Shorts script as JSON (schema_version 1). Every claim cites snapshot_id 1 and quotes the Source Pack verbatim.',
        user: `Topic: ${FIXTURE_TOPIC.title}\nUse 4 scenes and 55 to 68 spoken words.\nBrief: ${JSON.stringify(cannedBrief())}\n\nSource Pack:\n${FIXTURE_SNAPSHOT.text}`,
      })
      .catch((error: unknown) => error);

    if (outcome instanceof LlmError) expect(outcome.kind).toBe('schema');
    else expect(outcome).toMatchObject({ output: { schema_version: 1 } });
  }, 180_000);

  it('answers verify for exactly the claims sent, and policy, on the fixture script', async () => {
    const script = ScriptSchema.parse(cannedScript(1, 25));
    const verify = await client.generateJSON({ purpose: 'verify', model, schema: VerifyAnswerSchema, schemaName: 'claim_verification', ...verifyPrompt(script, pack) });
    const policy = await client.generateJSON({ purpose: 'policy', model, schema: PolicyAnswerSchema, schemaName: 'policy_screen', ...policyPrompt(script) });

    expect(verify.output.results.map((result) => result.claim_id).sort()).toEqual(script.claims.map((claim) => claim.id).sort());
    expect(Array.isArray(policy.output.violations)).toBe(true);
  }, 180_000);

  it('lists the configured model and passes a small schema request', async () => {
    const [health] = await client.healthCheck([model]);

    expect(health).toMatchObject({ listed: true, schemaOk: true });
  }, 120_000);

  it('reports an unknown model as model_unavailable', async () => {
    const failure = await client
      .generateJSON({ purpose: 'brief', model: { provider: 'gemini', model: 'gemini-no-such-model-4f8e2c' }, schema: BriefSchema, schemaName: 'b', system: 's', user: 'u' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(LlmError);
    expect((failure as LlmError).kind).toBe('model_unavailable');
  }, 60_000);

  it('reports a bad API key as auth', async () => {
    const failure = await new GeminiLlmClient({ apiKey: 'AIza_invalid_key_for_contract_test' })
      .generateJSON({ purpose: 'brief', model, schema: BriefSchema, schemaName: 'b', system: 's', user: 'u' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(LlmError);
    expect((failure as LlmError).kind).toBe('auth');
  }, 60_000);
});
