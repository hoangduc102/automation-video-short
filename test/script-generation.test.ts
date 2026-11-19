import { describe, expect, it } from 'vitest';
import { cannedBrief, cannedScript } from '../src/dev/fixture.ts';
import { toGeneratedScript, type Script } from '../src/domain/script.ts';
import { LlmError } from '../src/ports/llm.ts';
import { ExitCode } from '../src/process/exit-codes.ts';
import { createScenario, type Scenario } from './harness.ts';

const videoRow = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT * FROM videos`).get() as Record<string, unknown> | undefined;
const storedScript = (scenario: Scenario) => JSON.parse(videoRow(scenario)!.script_json as string);
const llmCalls = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT purpose, provider, model, attempt, tokens_in, tokens_out, latency_ms, ok, error FROM llm_calls ORDER BY id`).all() as {
    purpose: string;
    provider: string;
    model: string;
    attempt: number;
    tokens_in: number | null;
    tokens_out: number | null;
    latency_ms: number | null;
    ok: number;
    error: string | null;
  }[];

const topicState = (scenario: Scenario, topicId: number) =>
  scenario.openDb().prepare(`SELECT status, fail_count FROM topics WHERE id = ?`).get(topicId);

/**
 * The fixture script for `targetSeconds` with `scenes` scenes whose spoken words (hook plus
 * every narration) total exactly `words`. The fixture hook has 10 words.
 */
function scriptWith(snapshotId: number, targetSeconds: number, scenes: number, words: number): Script {
  const script = cannedScript(snapshotId, targetSeconds);
  const base = script.scenes[3]!;
  script.scenes = Array.from({ length: scenes }, (_, i) => ({ ...(script.scenes[i] ?? base), id: i + 1 }));
  const perScene = words - 10;
  script.scenes.forEach((scene, i) => {
    const count = Math.floor(perScene / scenes) + (i < perScene % scenes ? 1 : 0);
    scene.narration = Array.from({ length: count }, (_, w) => (w === 0 ? 'Shoppers' : 'compare')).join(' ') + '.';
  });
  return script;
}

/** Seeds the fixture with `env` overrides and scripts the brief; the test scripts the script answers. */
async function fixtureScenario(env: Record<string, string> = {}) {
  const scenario = await createScenario();
  Object.assign(scenario.env, env);
  const seeded = scenario.seedFixture();
  scenario.llm.reset();
  scenario.llm.respond('brief', { output: cannedBrief() });
  return { scenario, ...seeded };
}

describe('script generation with Groq', () => {
  it('asks GROQ_MODEL for the brief and the script and stores scene data given as leaf paths as an object', async () => {
    const scenario = await createScenario();
    const { snapshotId } = scenario.seedFixture();
    scenario.llm.reset();
    scenario.llm.respond('brief', { output: cannedBrief() });
    const script = cannedScript(snapshotId, 25);
    // Figures on screen must map to a claim (Layer 1): c1 quotes "16 of 100 shoppers".
    script.scenes[1]!.data = { bars: [{ label: 'Small', value: 16 }, { label: 'All', value: 100 }] };
    scenario.llm.respond('script', { output: toGeneratedScript(script) });

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.OK);
    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', llm_model: 'openai/gpt-oss-120b' });
    expect(scenario.llm.calls.map((call) => [call.purpose, call.model])).toEqual([
      ['brief', { provider: 'groq', model: 'openai/gpt-oss-120b' }],
      ['script', { provider: 'groq', model: 'openai/gpt-oss-120b' }],
      ['verify', { provider: 'gemini', model: 'gemini-3.5-flash-lite' }],
      ['policy', { provider: 'gemini', model: 'gemini-3.5-flash-lite' }],
    ]);
    expect(storedScript(scenario)).toMatchObject({ schema_version: 1 });
    expect(storedScript(scenario).scenes[0].data).toEqual({ value: 16, label: 'of 100 shoppers' });
    expect(storedScript(scenario).scenes[1].data).toEqual({
      bars: [
        { label: 'Small', value: 16 },
        { label: 'All', value: 100 },
      ],
    });
  });

  it('accepts data keys that share a name with built-in object properties', async () => {
    const { scenario, snapshotId } = await fixtureScenario();
    const script = cannedScript(snapshotId, 25);
    script.scenes[1]!.data = { toString: 'label', valueOf: { amount: 16 } };
    scenario.llm.respond('script', { output: toGeneratedScript(script) });

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(storedScript(scenario).scenes[1].data).toEqual({ toString: 'label', valueOf: { amount: 16 } });
  });

  it("feeds a script outside the Duration Bucket's word bounds back to the model and keeps the corrected one", async () => {
    const { scenario, snapshotId } = await fixtureScenario({ DURATION_BUCKETS: '35,25,50' });
    scenario.llm.respond(
      'script',
      { output: toGeneratedScript(scriptWith(snapshotId, 35, 4, 62)) },
      { output: toGeneratedScript(scriptWith(snapshotId, 35, 5, 88)) },
    );

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', target_seconds: 35 });
    expect(storedScript(scenario).scenes).toHaveLength(5);
    const scriptCalls = llmCalls(scenario).filter((call) => call.purpose === 'script');
    expect(scriptCalls.map(({ attempt, ok }) => ({ attempt, ok }))).toEqual([
      { attempt: 1, ok: 0 },
      { attempt: 2, ok: 1 },
    ]);
    expect(scriptCalls[0]!.error).toMatch(/62 spoken words.*80.96/);
    const retry = scenario.llm.calls.filter((call) => call.purpose === 'script')[1]!;
    expect(retry.user).toMatch(/62 spoken words.*80.96/);
  });

  it('feeds a scene count the Duration Bucket does not allow back to the model', async () => {
    const { scenario, snapshotId } = await fixtureScenario();
    scenario.llm.respond(
      'script',
      { output: toGeneratedScript(scriptWith(snapshotId, 25, 5, 62)) },
      { output: toGeneratedScript(scriptWith(snapshotId, 25, 4, 62)) },
    );

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    const retry = scenario.llm.calls.filter((call) => call.purpose === 'script')[1]!;
    expect(retry.user).toMatch(/5 scenes.*exactly 4/);
  });

  it('derives the word bounds from WPM_BASE and PAUSE_MS', async () => {
    // 25s bucket, 4 scenes: (25 - 4 * 0.25) * 2.0 / ((25 - 4 * 0.25) * 2.6) of 55–68 words = 42–52.
    const { scenario, snapshotId } = await fixtureScenario({ WPM_BASE: '2.0' });
    scenario.llm.respond(
      'script',
      { output: toGeneratedScript(scriptWith(snapshotId, 25, 4, 62)) },
      { output: toGeneratedScript(scriptWith(snapshotId, 25, 4, 50)) },
    );

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(scenario.llm.calls.find((call) => call.purpose === 'script')!.user).toMatch(/42 to 52 spoken words/);
    expect(llmCalls(scenario).find((call) => call.purpose === 'script' && call.ok === 0)!.error).toMatch(/62 spoken words.*42.52/);
  });

  it('records tokens, latency and outcome of every call, and the winning generator on the video', async () => {
    const { scenario, snapshotId } = await fixtureScenario();
    scenario.llm.respond('script', { output: toGeneratedScript(cannedScript(snapshotId, 25)), tokensIn: 1234, tokensOut: 567 });

    await scenario.runOnce();

    const call = { provider: 'groq', model: 'openai/gpt-oss-120b', attempt: 1, latency_ms: 50, ok: 1, error: null };
    const verifier = { ...call, provider: 'gemini', model: 'gemini-3.5-flash-lite', tokens_in: 100, tokens_out: 200 };
    expect(llmCalls(scenario)).toEqual([
      { ...call, purpose: 'brief', tokens_in: 100, tokens_out: 200 },
      { ...call, purpose: 'script', tokens_in: 1234, tokens_out: 567 },
      { ...verifier, purpose: 'verify' },
      { ...verifier, purpose: 'policy' },
    ]);
    expect(videoRow(scenario)!.llm_model).toBe('openai/gpt-oss-120b');
  });
});

describe('script generation retries', () => {
  it('feeds a schema error back to the model with the failing path', async () => {
    const { scenario, snapshotId } = await fixtureScenario();
    const valid = toGeneratedScript(cannedScript(snapshotId, 25));
    scenario.llm.respond('script', { output: { ...valid, title: 't'.repeat(90) } }, { output: valid });

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    const [first, retry] = scenario.llm.calls.filter((call) => call.purpose === 'script');
    expect(first!.user).not.toMatch(/rejected/);
    expect(retry!.user).toMatch(/previous answer was rejected[\s\S]*title/);
    expect(llmCalls(scenario).filter((call) => call.purpose === 'script').map((call) => call.ok)).toEqual([0, 1]);
  });

  it('gives up after 3 fed-back errors: FAILED_LLM, fail_count + 1 and an alert', async () => {
    const { scenario, snapshotId, topicId } = await fixtureScenario();
    const tooShort = { output: toGeneratedScript(scriptWith(snapshotId, 25, 4, 30)) };
    scenario.llm.respond('script', tooShort, tooShort, tooShort, tooShort, tooShort);

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.OK);
    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_LLM' });
    const scriptCalls = llmCalls(scenario).filter((call) => call.purpose === 'script');
    expect(scriptCalls.map((call) => [call.attempt, call.ok])).toEqual([
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ]);
    expect(topicState(scenario, topicId)).toEqual({ status: 'ready', fail_count: 1 });
    const report = scenario.telegram.messages.at(-1)!.text;
    expect(report).toContain('FAILED_LLM');
    expect(report).toMatch(/script generation failed after 4 calls/);
  });

  it('blocks the Topic on its third failure and says so in the alert', async () => {
    const { scenario, topicId } = await fixtureScenario();
    scenario.openWritableDb().prepare(`UPDATE topics SET fail_count = 2 WHERE id = ?`).run(topicId);
    scenario.llm.reset();
    scenario.llm.respond('brief', { error: new LlmError('auth', 'Invalid API Key') });

    await scenario.runOnce();

    expect(topicState(scenario, topicId)).toEqual({ status: 'blocked', fail_count: 3 });
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/blocked/);
  });

  it('backs off on transient errors, honouring retry-after, and then succeeds', async () => {
    const { scenario, snapshotId } = await fixtureScenario();
    scenario.llm.respond(
      'script',
      { error: new LlmError('transient', 'HTTP 503') },
      { error: new LlmError('transient', 'HTTP 429 rate_limit_exceeded', { retryAfterMs: 9_000 }) },
      { output: toGeneratedScript(cannedScript(snapshotId, 25)) },
    );

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(scenario.clock.sleeps).toEqual([2_000, 9_000]);
    const scriptCalls = llmCalls(scenario).filter((call) => call.purpose === 'script');
    expect(scriptCalls.map((call) => [call.attempt, call.ok])).toEqual([
      [1, 0],
      [2, 0],
      [3, 1],
    ]);
    // A retry after a transient error resends the same request, without feedback.
    expect(scenario.llm.calls.filter((call) => call.purpose === 'script').every((call) => !/rejected/.test(call.user))).toBe(true);
  });

  it('leaves GROQ_MODEL at once, without waiting, when retry-after is longer than the backoff ceiling', async () => {
    const { scenario, snapshotId } = await fixtureScenario();
    scenario.llm.reset();
    scenario.llm.respond(
      'brief',
      { error: new LlmError('transient', 'HTTP 429 tokens per day', { retryAfterMs: 3_600_000 }) },
      { output: cannedBrief() },
    );
    scenario.llm.respond('script', { output: toGeneratedScript(cannedScript(snapshotId, 25)) });

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', llm_model: 'gemini-3.5-flash-lite' });
    expect(scenario.clock.sleeps).toEqual([]);
    expect(llmCalls(scenario).filter((call) => call.purpose === 'brief').map((call) => [call.model, call.ok])).toEqual([
      ['openai/gpt-oss-120b', 0],
      ['gemini-3.5-flash-lite', 1],
    ]);
    expect(llmCalls(scenario)[0]!.error).toMatch(/tokens per day/);
  });

  it('retries a transient error 3 times before leaving the model', async () => {
    const { scenario, snapshotId } = await fixtureScenario();
    const busy = { error: new LlmError('transient', 'HTTP 503') };
    scenario.llm.reset();
    scenario.llm.respond('brief', busy, busy, busy, busy, { output: cannedBrief() });
    scenario.llm.respond('script', { output: toGeneratedScript(cannedScript(snapshotId, 25)) });

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', llm_model: 'gemini-3.5-flash-lite' });
    expect(scenario.clock.sleeps).toEqual([2_000, 4_000, 8_000]);
    expect(llmCalls(scenario).filter((call) => call.purpose === 'brief').map((call) => [call.model, call.attempt, call.ok])).toEqual([
      ['openai/gpt-oss-120b', 1, 0],
      ['openai/gpt-oss-120b', 2, 0],
      ['openai/gpt-oss-120b', 3, 0],
      ['openai/gpt-oss-120b', 4, 0],
      ['gemini-3.5-flash-lite', 5, 1],
    ]);
  });

  it('does not retry an authentication error, and fails the video when every generator refuses', async () => {
    const { scenario } = await fixtureScenario();
    const refused = { error: new LlmError('auth', 'Invalid API Key') };
    scenario.llm.reset();
    scenario.llm.respond('brief', refused, refused, refused);

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_LLM' });
    expect(llmCalls(scenario).map((call) => [call.model, call.ok])).toEqual([
      ['openai/gpt-oss-120b', 0],
      ['gemini-3.5-flash-lite', 0],
      ['openai/gpt-oss-20b', 0],
    ]);
    expect(llmCalls(scenario)[0]!.error).toMatch(/Invalid API Key/);
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/brief generation failed after 3 calls: no usable model left/);
  });
});

describe('Duration Bucket configuration', () => {
  it('refuses DURATION_BUCKETS outside the calibrated 25, 35 and 50 seconds', async () => {
    const scenario = await createScenario();
    scenario.env.DURATION_BUCKETS = '25,40';

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    expect(scenario.logLines.join('\n')).toMatch(/DURATION_BUCKETS.*40/);
  });
});

