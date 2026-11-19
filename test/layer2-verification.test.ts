import { describe, expect, it } from 'vitest';
import { cannedBrief, cannedScript } from '../src/dev/fixture.ts';
import { toGeneratedScript, type Script } from '../src/domain/script.ts';
import { LlmError } from '../src/ports/llm.ts';
import { ExitCode } from '../src/process/exit-codes.ts';
import { createScenario, type Scenario } from './harness.ts';

const GROQ = 'openai/gpt-oss-120b';
const GEMINI = 'gemini-3.5-flash-lite';
const GROQ_FALLBACK = 'openai/gpt-oss-20b';

const videoRow = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT * FROM videos`).get() as Record<string, unknown> | undefined;
const llmCalls = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT purpose, provider, model, attempt, ok, error FROM llm_calls ORDER BY id`).all() as {
    purpose: string;
    provider: string;
    model: string;
    attempt: number;
    ok: number;
    error: string | null;
  }[];
const callsOf = (scenario: Scenario, purpose: string) => scenario.llm.calls.filter((call) => call.purpose === purpose);
const gate1Of = (scenario: Scenario) => scenario.telegram.messages.find((message) => message.text.startsWith('<b>Cổng 1'));

const supported = (...claimIds: string[]) => ({
  output: { results: claimIds.map((claim_id) => ({ claim_id, supported: true, mismatch: 'none', note: '' })) },
});
const noViolations = { output: { violations: [] } };

/** The fixture Topic and brief; the test scripts the script, verify and policy answers. */
async function fixtureScenario() {
  const scenario = await createScenario();
  const seeded = scenario.seedFixture();
  scenario.llm.reset();
  scenario.llm.respond('brief', { output: cannedBrief() });
  const valid = () => cannedScript(seeded.snapshotId, 25);
  const answerScripts = (...scripts: Script[]) =>
    scenario.llm.respond('script', ...scripts.map((script) => ({ output: toGeneratedScript(script) })));
  return { scenario, ...seeded, valid, answerScripts };
}

describe('Layer 2 verification', () => {
  it('runs one verify call on all claims, then one policy call, on Gemini when Groq wrote the script', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    answerScripts(valid());
    scenario.llm.respond('verify', supported('c1', 'c2'));
    scenario.llm.respond('policy', noViolations);

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.OK);
    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', llm_model: GROQ, verifier_llm_model: GEMINI });
    expect(scenario.llm.calls.map((call) => [call.purpose, call.model.model])).toEqual([
      ['brief', GROQ],
      ['script', GROQ],
      ['verify', GEMINI],
      ['policy', GEMINI],
    ]);
    const [verify] = callsOf(scenario, 'verify');
    // Every claim goes out with its quote and the source it came from.
    expect(verify!.user).toContain('16 of 100 shoppers chose the small plan');
    expect(verify!.user).toContain('shoppers compared the middle plan against it');
    expect(verify!.user).toContain('https://example.invalid/fixture/decoy-pricing');
    const [policy] = callsOf(scenario, 'policy');
    expect(policy!.user).toContain(valid().hook);
    expect(policy!.user).toContain(valid().description);
    expect(llmCalls(scenario).filter((call) => call.purpose === 'verify' || call.purpose === 'policy')).toEqual([
      { purpose: 'verify', provider: 'gemini', model: GEMINI, attempt: 1, ok: 1, error: null },
      { purpose: 'policy', provider: 'gemini', model: GEMINI, attempt: 1, ok: 1, error: null },
    ]);
    const gate1 = gate1Of(scenario)!.text;
    expect(gate1).toContain(`Generator: ${GROQ}`);
    expect(gate1).toContain(`Verifier: ${GEMINI}`);
    expect(gate1).not.toContain('verifier không độc lập');
  });

  it('regenerates the script with each unsupported claim fed back, then sends the verified one to Gate 1', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    answerScripts(valid(), valid());
    scenario.llm.respond(
      'verify',
      {
        output: {
          results: [
            { claim_id: 'c1', supported: false, mismatch: 'period', note: 'the quote gives no year' },
            { claim_id: 'c2', supported: true, mismatch: 'none', note: '' },
          ],
        },
      },
      supported('c1', 'c2'),
    );

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(scenario.llm.calls.map((call) => call.purpose)).toEqual(['brief', 'script', 'verify', 'policy', 'script', 'verify', 'policy']);
    const retry = callsOf(scenario, 'script')[1]!;
    expect(retry.user).toMatch(/previous answer was rejected[\s\S]*claim c1 is not supported[\s\S]*period[\s\S]*the quote gives no year/);
    const scriptRows = llmCalls(scenario).filter((call) => call.purpose === 'script');
    expect(scriptRows.map((call) => call.ok)).toEqual([0, 1]);
    expect(scriptRows[0]!.error).toMatch(/claim c1 is not supported/);
  });

  it('feeds a policy finding back to the scriptwriter', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    answerScripts(valid(), valid());
    scenario.llm.respond(
      'policy',
      {
        output: {
          violations: [
            { category: 'misleading_hook', field: 'hook', excerpt: 'Nobody buys the third plan', note: 'the video never shows sales data' },
          ],
        },
      },
      noViolations,
    );

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(callsOf(scenario, 'script')[1]!.user).toMatch(
      /hook: policy misleading_hook: "Nobody buys the third plan" \(the video never shows sales data\)/,
    );
  });

  it('fails the video as FAILED_LLM when claims stay unsupported after 3 regenerations, without Gate 1', async () => {
    const { scenario, topicId, valid, answerScripts } = await fixtureScenario();
    answerScripts(valid(), valid(), valid(), valid());
    const unsupported = {
      output: {
        results: [
          { claim_id: 'c1', supported: false, mismatch: 'subject', note: 'another company' },
          { claim_id: 'c2', supported: true, mismatch: 'none', note: '' },
        ],
      },
    };
    scenario.llm.respond('verify', unsupported, unsupported, unsupported, unsupported);

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.OK);
    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_LLM' });
    expect(callsOf(scenario, 'script')).toHaveLength(4);
    expect(gate1Of(scenario)).toBeUndefined();
    expect(scenario.openDb().prepare(`SELECT fail_count FROM topics WHERE id = ?`).pluck().get(topicId)).toBe(1);
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/script generation failed after 4 calls: claims\.0: claim c1 is not supported/);
  });

  it('counts a verify answer that skips, repeats or invents a claim ID as a failed attempt and asks again', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    answerScripts(valid());
    scenario.llm.respond('verify', supported('c1'), supported('c1', 'c1', 'c2'), supported('c1', 'c2', 'c9'), supported('c1', 'c2'));

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(callsOf(scenario, 'script')).toHaveLength(1);
    const verifyRows = llmCalls(scenario).filter((call) => call.purpose === 'verify');
    expect(verifyRows.map((call) => [call.attempt, call.ok])).toEqual([
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 1],
    ]);
    expect(verifyRows[0]!.error).toMatch(/missing claim_id c2/);
    expect(verifyRows[1]!.error).toMatch(/repeat claim_id c1/);
    expect(verifyRows[2]!.error).toMatch(/unknown claim_id c9/);
    expect(callsOf(scenario, 'verify')[1]!.user).toMatch(/previous answer was rejected[\s\S]*missing claim_id c2/);
  });

  it('fails the video when the verifier never covers exactly the claims sent', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    answerScripts(valid());
    scenario.llm.respond('verify', supported('c1'), supported('c1'), supported('c1'), supported('c1'));

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_LLM' });
    expect(callsOf(scenario, 'verify')).toHaveLength(4);
    expect(gate1Of(scenario)).toBeUndefined();
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/verify generation failed after 4 calls: results are missing claim_id c2/);
  });
});

describe('startup health check and verifier selection', () => {
  it('verifies on another Groq model with the "verifier không độc lập" warning when Gemini fails the health check', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    scenario.llm.unhealthyModels.add(GEMINI);
    answerScripts(valid());

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ verifier_llm_model: GROQ_FALLBACK });
    expect(scenario.llm.healthChecks).toEqual([
      [
        { provider: 'groq', model: GROQ },
        { provider: 'gemini', model: GEMINI },
        { provider: 'groq', model: GROQ_FALLBACK },
      ],
    ]);
    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', llm_model: GROQ });
    expect(scenario.llm.calls.map((call) => [call.purpose, call.model.model])).toEqual([
      ['brief', GROQ],
      ['script', GROQ],
      ['verify', GROQ_FALLBACK],
      ['policy', GROQ_FALLBACK],
    ]);
    const gate1 = gate1Of(scenario)!.text;
    expect(gate1).toContain(`Generator: ${GROQ} · Verifier: ${GROQ_FALLBACK}`);
    expect(gate1).toContain('⚠️ verifier không độc lập');
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/LLM_PROVIDER_2_MODEL gemini-3\.5-flash-lite không dùng được: gemini-3\.5-flash-lite is not listed/);
  });

  it('alerts on a missing GROQ_MODEL and writes with Gemini, verified cross-family on GROQ_FALLBACK_MODEL', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    scenario.llm.unhealthyModels.add(GROQ);
    answerScripts(valid());

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', llm_model: GEMINI });
    expect(scenario.llm.calls.map((call) => [call.purpose, call.model.model])).toEqual([
      ['brief', GEMINI],
      ['script', GEMINI],
      ['verify', GROQ_FALLBACK],
      ['policy', GROQ_FALLBACK],
    ]);
    const gate1 = gate1Of(scenario)!.text;
    expect(gate1).toContain(`Generator: ${GEMINI} · Verifier: ${GROQ_FALLBACK}`);
    expect(gate1).not.toContain('verifier không độc lập');
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(
      /GROQ_MODEL openai\/gpt-oss-120b không dùng được: openai\/gpt-oss-120b is not listed; sinh kịch bản bằng gemini-3\.5-flash-lite/,
    );
  });

  it('stops the run without creating a video when fewer than two models pass the health check', async () => {
    const { scenario, topicId } = await fixtureScenario();
    scenario.llm.unhealthyModels.add(GROQ);
    scenario.llm.unhealthyModels.add(GEMINI);

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.OK);
    expect(videoRow(scenario)).toBeUndefined();
    expect(scenario.llm.calls).toEqual([]);
    expect(scenario.openDb().prepare(`SELECT status, fail_count FROM topics WHERE id = ?`).get(topicId)).toEqual({ status: 'ready', fail_count: 0 });
    const report = scenario.telegram.messages.at(-1)!.text;
    expect(report).toMatch(/GROQ_MODEL openai\/gpt-oss-120b không dùng được/);
    expect(report).toMatch(/LLM_PROVIDER_2_MODEL gemini-3\.5-flash-lite không dùng được/);
    expect(report).toMatch(/Dừng lượt, không tạo video: cần ít nhất 2 model LLM dùng được .* hiện có 1/);
  });

  it('spends no health-check requests when there is nothing to admit', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    answerScripts(valid());
    await scenario.runOnce();
    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });

    // The single scripting slot is taken by the video waiting at Gate 1.
    await scenario.runOnce();

    expect(scenario.llm.healthChecks).toHaveLength(1);
  });
});

describe('Cross-Family Verification during the run', () => {
  it('verifies a Gemini script on Groq when GROQ_MODEL failed mid-run, never on the failed model', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    scenario.llm.reset();
    scenario.llm.respond('brief', { error: new LlmError('model_unavailable', 'model_decommissioned') }, { output: cannedBrief() });
    answerScripts(valid());

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', llm_model: GEMINI });
    expect(scenario.llm.calls.map((call) => [call.purpose, call.model.model])).toEqual([
      ['brief', GROQ],
      ['brief', GEMINI],
      ['script', GEMINI],
      ['verify', GROQ_FALLBACK],
      ['policy', GROQ_FALLBACK],
    ]);
    const gate1 = gate1Of(scenario)!.text;
    expect(gate1).toContain(`Generator: ${GEMINI} · Verifier: ${GROQ_FALLBACK}`);
    expect(gate1).not.toContain('verifier không độc lập');
  });

  it('falls back to GROQ_FALLBACK_MODEL third and verifies its script on Gemini', async () => {
    const { scenario, valid, answerScripts } = await fixtureScenario();
    scenario.llm.reset();
    // Gemini refuses the generation request but stays usable for other calls.
    const refused = { error: new LlmError('other', 'HTTP 400 INVALID_ARGUMENT schema too complex') };
    scenario.llm.respond('brief', { error: new LlmError('auth', 'Invalid API Key') }, refused, { output: cannedBrief() });
    scenario.llm.respond('script', refused);
    answerScripts(valid());

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', llm_model: GROQ_FALLBACK });
    expect(scenario.llm.calls.map((call) => [call.purpose, call.model.model])).toEqual([
      ['brief', GROQ],
      ['brief', GEMINI],
      ['brief', GROQ_FALLBACK],
      ['script', GEMINI],
      ['script', GROQ_FALLBACK],
      ['verify', GEMINI],
      ['policy', GEMINI],
    ]);
    expect(gate1Of(scenario)!.text).toContain(`Generator: ${GROQ_FALLBACK} · Verifier: ${GEMINI}`);
  });

  it('fails closed as FAILED_LLM when no model other than the generator is left to verify', async () => {
    const { scenario, topicId, valid, answerScripts } = await fixtureScenario();
    scenario.llm.reset();
    scenario.llm.respond(
      'brief',
      { error: new LlmError('model_unavailable', 'model_not_found') },
      { error: new LlmError('auth', 'API key revoked') },
      { output: cannedBrief() },
    );
    answerScripts(valid());

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_LLM' });
    expect(callsOf(scenario, 'verify')).toEqual([]);
    expect(callsOf(scenario, 'policy')).toEqual([]);
    expect(gate1Of(scenario)).toBeUndefined();
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/no verifier available: no usable model other than the generator openai\/gpt-oss-20b/);
    expect(scenario.openDb().prepare(`SELECT status, fail_count FROM topics WHERE id = ?`).get(topicId)).toEqual({ status: 'ready', fail_count: 1 });
    // The unverified script is not recorded as accepted.
    expect(llmCalls(scenario).find((call) => call.purpose === 'script')).toMatchObject({ ok: 0, error: expect.stringMatching(/no verifier/) });
  });
});
