import { describe, expect, it } from 'vitest';
import { cannedBrief, cannedScript } from '../src/dev/fixture.ts';
import { toGeneratedScript, type Script } from '../src/domain/script.ts';
import { LlmError } from '../src/ports/llm.ts';
import { createScenario, type Scenario } from './harness.ts';

const videoRow = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT * FROM videos`).get() as Record<string, unknown> | undefined;
const scriptCalls = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT attempt, ok, error FROM llm_calls WHERE purpose = 'script' ORDER BY id`).all() as {
    attempt: number;
    ok: number;
    error: string | null;
  }[];
const scriptPrompts = (scenario: Scenario) => scenario.llm.calls.filter((call) => call.purpose === 'script').map((call) => call.user);

/** The fixture Topic and brief, ready for the test to script the scriptwriter's answers. */
async function fixtureScenario() {
  const scenario = await createScenario();
  const seeded = scenario.seedFixture();
  scenario.llm.reset();
  scenario.llm.respond('brief', { output: cannedBrief() });
  const valid = () => cannedScript(seeded.snapshotId, 25);
  /** Scripts `first` as the first answer and the valid fixture script as the second. */
  const answer = (...scripts: Script[]) => scenario.llm.respond('script', ...scripts.map((script) => ({ output: toGeneratedScript(script) })));
  const setSnapshotText = (text: string) =>
    scenario.openWritableDb().prepare(`UPDATE source_snapshots SET text = ? WHERE id = ?`).run(text, seeded.snapshotId);
  return { scenario, ...seeded, valid, answer, setSnapshotText };
}

/** Runs once with `defective` then the valid fixture script; returns the first rejection. */
async function rejectionOf(defective: (script: Script) => void) {
  const { scenario, valid, answer } = await fixtureScenario();
  const script = valid();
  defective(script);
  answer(script, valid());
  await scenario.runOnce();
  expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
  const calls = scriptCalls(scenario);
  expect(calls.map((call) => call.ok)).toEqual([0, 1]);
  const prompt = scriptPrompts(scenario)[1]!;
  return { error: calls[0]!.error!, prompt };
}

describe('Layer 1: source quotes', () => {
  it('feeds back a source_quote that is not in its Source Snapshot', async () => {
    const { error, prompt } = await rejectionOf((script) => {
      script.claims[1]!.source_quote = 'shoppers always prefer the middle plan';
    });

    expect(error).toMatch(/claims\.1\.source_quote: .*not found in snapshot/);
    expect(prompt).toMatch(/previous answer was rejected[\s\S]*claims\.1\.source_quote: .*not found in snapshot/);
  });

  it('accepts a quote that differs from the snapshot only in Unicode form, whitespace, quotes, dashes and ellipses', async () => {
    const { scenario, valid, answer, setSnapshotText } = await fixtureScenario();
    setSnapshotText(
      'In the fixture study, 16 of 100 shoppers chose the small plan.\n\nThe café owner said “the middle plan”' +
        ' was—by far—the one they’d pick… Then shoppers compared the middle plan against it.',
    );
    const script = valid();
    script.claims[1]!.source_quote = "café owner said \"the middle plan\" was-by far-the one they'd pick... Then";
    answer(script);

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(scriptCalls(scenario).map((call) => call.ok)).toEqual([1]);
    // Stored as the model wrote it; normalization is for comparison only.
    expect(JSON.parse(videoRow(scenario)!.script_json as string).claims[1].source_quote).toBe(script.claims[1]!.source_quote);
  });
});

/** A numeric claim c3 quoting `quote`, which is appended to the fixture snapshot. */
function withNumericClaim(script: Script, value: number | null, unit: string | null, quote: string): void {
  script.claims.push({
    id: 'c3',
    type: 'numeric',
    text: 'An extra figure from the source.',
    value,
    unit,
    metric: 'figure',
    period: null,
    snapshot_id: script.claims[0]!.snapshot_id,
    source_quote: quote,
  });
}
const FIXTURE_TEXT =
  'In the fixture study, 16 of 100 shoppers chose the small plan when only two plans were shown. When a third, ' +
  'clearly worse plan was added, shoppers compared the middle plan against it instead of against the price alone.';

describe('Layer 1: numeric claims', () => {
  it.each([
    { quote: 'about 1,000 shoppers took part', value: 1000, unit: 'shoppers' },
    { quote: 'about 1000 shoppers took part', value: 1000, unit: 'shopper' },
    { quote: 'about 1 thousand shoppers took part', value: 1000, unit: 'shoppers' },
    { quote: 'the plan earned $2.5 million', value: 2_500_000, unit: 'USD' },
    { quote: 'the plan earned $2.5 million', value: 2.5, unit: 'million USD' },
    { quote: 'the plan earned 2.5 million dollars', value: 2.5, unit: 'million USD' },
    { quote: 'it cost €12 a month', value: 12, unit: 'EUR' },
    { quote: '16 percent of shoppers', value: 16, unit: '%' },
    { quote: '16% of shoppers', value: 16, unit: 'percent' },
    { quote: 'a plan at 9,99 euros', value: 9.99, unit: 'EUR' },
  ])('accepts $value $unit quoted as "$quote"', async ({ quote, value, unit }) => {
    const { scenario, valid, answer, setSnapshotText } = await fixtureScenario();
    setSnapshotText(`${FIXTURE_TEXT} Elsewhere, ${quote}.`);
    const script = valid();
    withNumericClaim(script, value, unit, quote);
    answer(script);

    await scenario.runOnce();

    expect(scriptCalls(scenario)).toEqual([{ attempt: 1, ok: 1, error: null }]);
  });

  it.each([
    { value: 17, unit: 'shoppers', quote: '16 of 100 shoppers', error: /claims\.2\.value: .*17 does not appear in its quote/ },
    { value: null, unit: 'shoppers', quote: '16 of 100 shoppers', error: /claims\.2\.value: .*numeric claim c3 has no value/ },
    { value: 16, unit: 'USD', quote: '16 of 100 shoppers', error: /claims\.2\.unit: .*USD does not appear in its quote/ },
    { value: 16, unit: 'percent', quote: '16 of 100 shoppers', error: /claims\.2\.unit: .*percent does not appear in its quote/ },
    { value: 12, unit: 'USD', quote: 'it cost €12 a month', error: /claims\.2\.unit: .*quote gives 12 in EUR/ },
    { value: 12, unit: 'months', quote: 'it cost €12 a month', error: /claims\.2\.unit: .*quote gives 12 in EUR/ },
    { value: 12, unit: 'EUR', quote: '   ', error: /claims\.2\.source_quote: .*quote of claim c3 is empty/ },
  ])('feeds back $value $unit quoted as "$quote"', async ({ value, unit, quote, error }) => {
    const { scenario, valid, answer, setSnapshotText } = await fixtureScenario();
    setSnapshotText(`${FIXTURE_TEXT} Elsewhere, it cost €12 a month.`);
    const script = valid();
    withNumericClaim(script, value, unit, quote);
    answer(script, valid());

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(scriptCalls(scenario)[0]!.error).toMatch(error);
  });
});

describe('Layer 1: numbers without a claim', () => {
  it.each([
    { where: 'a headline', defect: (s: Script) => (s.scenes[1]!.headline = '40% pick the middle'), error: /scenes\.1\.headline: number "40%" has no matching claim/ },
    { where: 'a narration', defect: (s: Script) => (s.scenes[2]!.narration = 'Around 2,000 shoppers compare the middle plan against the bad one.'), error: /scenes\.2\.narration: number "2,000" has no matching claim/ },
    { where: 'words in a narration', defect: (s: Script) => (s.scenes[2]!.narration = 'Some forty shoppers compare the middle plan against the bad one now.'), error: /scenes\.2\.narration: number "forty" has no matching claim/ },
    { where: 'the hook', defect: (s: Script) => (s.hook = 'Nobody buys the third plan, and 9 in 10 never notice.'), error: /hook: number "9" has no matching claim/ },
    { where: 'scene data', defect: (s: Script) => (s.scenes[1]!.data = { bars: [{ label: 'Middle', value: 40 }] }), error: /scenes\.1\.data\.bars\.0\.value: number "40" has no matching claim/ },
    { where: 'a small number word with a unit', defect: (s: Script) => (s.scenes[3]!.narration = 'Prices rose five percent overnight, and it stops working once you know the cost.'), error: /scenes\.3\.narration: number "five" has no matching claim/ },
    { where: 'a data label', defect: (s: Script) => (s.scenes[0]!.data = { value: 16, label: 'of 120 shoppers' }), error: /scenes\.0\.data\.label: number "120" has no matching claim/ },
  ])('feeds back a number in $where that no claim backs', async ({ defect, error }) => {
    const { error: rejection, prompt } = await rejectionOf(defect);

    expect(rejection).toMatch(error);
    expect(prompt).toMatch(error);
  });

  it('accepts figures backed by a numeric claim in another format, and ordinary small number words', async () => {
    const { scenario, valid, answer } = await fixtureScenario();
    const script = valid();
    // c1 quotes "16 of 100 shoppers": 16 is its value, 100 is in its quote.
    script.scenes[0]!.narration = 'In the fixture study, 16 out of one hundred shoppers picked the small plan.';
    script.scenes[1]!.narration = 'Add one clearly worse plan to the two, and people stop judging price alone.';
    script.scenes[1]!.data = { bars: [{ label: 'Small', value: 16 }, { label: 'Others', value: 100 }] };
    script.scenes[3]!.narration = 'With twenty-twenty hindsight, it stops once you know what the product should cost.';
    answer(script);

    await scenario.runOnce();

    expect(scriptCalls(scenario)).toEqual([{ attempt: 1, ok: 1, error: null }]);
  });

  it('reads a scale word after digits as part of the figure, not as a figure of its own', async () => {
    const { scenario, valid, answer, setSnapshotText } = await fixtureScenario();
    setSnapshotText(`${FIXTURE_TEXT} Revenue reached 2,500,000 dollars.`);
    const script = valid();
    withNumericClaim(script, 2_500_000, 'USD', 'Revenue reached 2,500,000 dollars');
    script.scenes[3]!.narration = 'Revenue reached $2.5 million, yet it stops once you know what it should cost.';
    answer(script);

    await scenario.runOnce();

    expect(scriptCalls(scenario)).toEqual([{ attempt: 1, ok: 1, error: null }]);
  });
});

describe('Layer 1: limits and the non-duplicated hook', () => {
  it.each([
    {
      where: 'a hook over 14 words',
      defect: (s: Script) => (s.hook = 'Nobody ever buys the third plan on the menu, and that is exactly the whole point.'),
      error: /hook: the hook has 16 words; at most 14/,
    },
    {
      where: 'a first scene that repeats the hook',
      defect: (s: Script) => (s.scenes[0]!.narration = `${s.hook} In the fixture study, sixteen of a hundred shoppers chose small.`),
      error: /scenes\.0\.narration: .*must not start with the hook/,
    },
    {
      where: 'a repeated hook with other punctuation and case',
      defect: (s: Script) => (s.scenes[0]!.narration = 'NOBODY buys the third plan - and that is the point! Sixteen of a hundred chose small.'),
      error: /scenes\.0\.narration: .*must not start with the hook/,
    },
    {
      where: 'a chart label over 15 characters',
      defect: (s: Script) => (s.scenes[0]!.data = { value: 16, label: 'of 100 shoppers!!' }),
      error: /scenes\.0\.data\.label: the label has 17 characters; at most 15/,
    },
    {
      where: 'a nested chart label over 15 characters',
      defect: (s: Script) => (s.scenes[1]!.data = { bars: [{ label: 'The small plan only', value: 16 }] }),
      error: /scenes\.1\.data\.bars\.0\.label: the label has 19 characters; at most 15/,
    },
    { where: 'a title over 70 characters', defect: (s: Script) => (s.title = 't'.repeat(71)), error: /title: .*70/ },
    { where: 'a headline over 35 characters', defect: (s: Script) => (s.scenes[1]!.headline = 'h'.repeat(36)), error: /scenes\.1\.headline: .*35/ },
    { where: 'more than 8 tags', defect: (s: Script) => (s.tags = Array.from({ length: 9 }, (_, i) => `tag${'abcdefghi'[i]}`)), error: /tags: .*8/ },
  ])('feeds back $where', async ({ defect, error }) => {
    const { error: rejection, prompt } = await rejectionOf(defect);

    expect(rejection).toMatch(error);
    expect(prompt).toMatch(error);
  });

  it('accepts a first scene that only shares its opening word with the hook', async () => {
    const { scenario, valid, answer } = await fixtureScenario();
    const script = valid();
    script.scenes[0]!.narration = 'Nobody expected this: sixteen of a hundred shoppers picked the small plan.';
    answer(script);

    await scenario.runOnce();

    expect(scriptCalls(scenario)).toEqual([{ attempt: 1, ok: 1, error: null }]);
  });
});

describe('Layer 1: regex policy', () => {
  it.each([
    {
      where: 'guarantee language in a narration',
      defect: (s: Script) => (s.scenes[2]!.narration = 'Copy this menu and it is guaranteed to raise what people pay for the plan.'),
      error: /scenes\.2\.narration: policy: guarantee language \("guaranteed to"\)/,
    },
    {
      where: 'a risk-free promise in the title',
      defect: (s: Script) => (s.title = 'A risk-free profit from the middle plan'),
      error: /title: policy: guarantee language \("risk-free profit"\)/,
    },
    {
      where: 'investment advice in the hook',
      defect: (s: Script) => (s.hook = 'You should buy shares in companies that use this trick.'),
      error: /hook: policy: financial advice \("you should buy shares"\)/,
    },
    {
      where: 'medical advice in the description',
      defect: (s: Script) => (s.description = 'This pricing habit cures anxiety about money.'),
      error: /description: policy: medical advice \("cures anxiety"\)/,
    },
    {
      where: 'legal advice in a tag',
      defect: (s: Script) => (s.tags = ['pricing', 'legal advice']),
      error: /tags\.1: policy: legal advice \("legal advice"\)/,
    },
    {
      where: 'advice in a closing question',
      defect: (s: Script) => (s.closing_question = 'Should you invest in a company that does this?'),
      error: /closing_question: policy: financial advice \("should you invest in a company"\)/,
    },
    {
      where: 'a promised outcome',
      defect: (s: Script) => (s.description = 'This trick guarantees more profit every time.'),
      error: /description: policy: guarantee language \("guarantees more profit"\)/,
    },
    {
      where: 'guaranteed results',
      defect: (s: Script) => (s.description = 'Use it on your menu and results are guaranteed.'),
      error: /description: policy: guarantee language \("results are guaranteed"\)/,
    },
  ])('feeds back $where', async ({ defect, error }) => {
    const { error: rejection, prompt } = await rejectionOf(defect);

    expect(rejection).toMatch(error);
    expect(prompt).toMatch(error);
  });

  it.each([
    'Why a money-back guarantee and a decoy plan both reframe a price comparison.',
    'A risk-free trial makes buyers commit before they compare.',
    'Brands invest in decoys because they reframe the comparison.',
    'The decoy tells you you should buy the bigger popcorn.',
    'Get rich quick ads exploit scarcity the same way.',
  ])('accepts pricing and psychology talk: "%s"', async (description) => {
    const { scenario, valid, answer } = await fixtureScenario();
    const script = valid();
    script.description = description;
    answer(script);

    await scenario.runOnce();

    expect(scriptCalls(scenario)).toEqual([{ attempt: 1, ok: 1, error: null }]);
  });
});

describe('Layer 1: regeneration budget', () => {
  it('shares the 3 fed-back retries with schema errors, then fails the video as FAILED_LLM with the Layer 1 errors', async () => {
    const { scenario, valid, answer, topicId } = await fixtureScenario();
    const unbacked = valid();
    unbacked.scenes[1]!.headline = '40% pick the middle';
    scenario.llm.respond('script', { output: { ...toGeneratedScript(valid()), title: 't'.repeat(90) } });
    scenario.llm.respond('script', { error: new LlmError('transient', 'HTTP 503') });
    answer(unbacked, unbacked, unbacked, valid());

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_LLM' });
    // Schema error, transient error (own budget), then three Layer 1 rejections: 3 fed-back retries in all.
    expect(scriptCalls(scenario).map((call) => call.ok)).toEqual([0, 0, 0, 0, 0]);
    expect(scenario.openDb().prepare(`SELECT status, fail_count FROM topics WHERE id = ?`).get(topicId)).toEqual({
      status: 'ready',
      fail_count: 1,
    });
    expect(scenario.openDb().prepare(`SELECT COUNT(*) FROM claims`).pluck().get()).toBe(0);
    const report = scenario.telegram.messages.at(-1)!.text;
    expect(report).toContain('FAILED_LLM');
    expect(report).toMatch(/script generation failed after 5 calls: scenes\.1\.headline: number "40%" has no matching claim/);
  });

  it('stores the claims of the accepted script only, replacing those of rejected answers', async () => {
    const { scenario, valid, answer } = await fixtureScenario();
    const rejected = valid();
    withNumericClaim(rejected, 17, 'shoppers', '16 of 100 shoppers');
    answer(rejected, valid());

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    const claims = scenario.openDb().prepare(`SELECT id, value, source_quote FROM claims ORDER BY id`).all();
    expect(claims).toEqual([
      { id: 'c1', value: 16, source_quote: '16 of 100 shoppers chose the small plan' },
      { id: 'c2', value: null, source_quote: 'shoppers compared the middle plan against it' },
    ]);
  });
});
