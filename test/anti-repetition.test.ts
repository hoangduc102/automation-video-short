import { describe, expect, it } from 'vitest';
import { cannedBrief } from '../src/dev/fixture.ts';
import { toGeneratedScript } from '../src/domain/script.ts';
import type { LlmRequest } from '../src/ports/llm.ts';
import { fittingScript, marker } from './fakes/fake-writer.ts';
import { FakeRandomSource } from './fakes/fake-random.ts';
import type { Scenario } from './harness.ts';
import { addTopic, historyScenario, insertVideo, newVideos, passGate1 } from './pipeline-history.ts';

const env = { WARMUP_MODE: 'false', MAX_IN_FLIGHT: '9', WEEKLY_TARGET: '9' };

const promptsOf = (scenario: Scenario, purpose: string) =>
  scenario.llm.calls.filter((call) => call.purpose === purpose).map((call) => call.user);

/** A script answer that follows the prompt but uses the component order of fake-writer `variant`. */
const withComponentsOf = (variant: number) => ({
  output: (request: LlmRequest<unknown>) => {
    const script = fittingScript(Number(marker(request.user, 'snapshot')), 25, variant);
    return toGeneratedScript({
      ...script,
      angle_type: marker(request.user, 'angle_type'),
      structure_id: marker(request.user, 'structure_id'),
    });
  },
});

describe('Angle Type and Structure Template rotation', () => {
  it("draws a Structure Template other than the previous video's and the script follows it", async () => {
    const drawn = new Set<string>();
    for (let seed = 1; seed <= 10; seed++) {
      const { scenario, db } = await historyScenario(env);
      scenario.random = new FakeRandomSource(seed);
      const previous = addTopic(db, 'previous', 'pricing', { status: 'used' });
      addTopic(db, 'next', 'scarcity');
      insertVideo(db, { topicId: previous, state: 'PUBLISHED', publishedAt: '2026-11-17T00:00:00.000Z', structureId: 'before-after' });

      await scenario.runOnce();

      const [video] = newVideos(scenario);
      expect(video).toMatchObject({ state: 'SCRIPT_REVIEW' });
      expect(JSON.parse(video!.script_json!).structure_id).toBe(video!.structure_id);
      drawn.add(video!.structure_id!);
    }
    expect(drawn.has('before-after')).toBe(false);
    expect(drawn.size).toBeGreaterThan(1);
  });

  it('feeds a script that leaves its Structure Template or Angle Type back to the model', async () => {
    const { scenario, db } = await historyScenario(env);
    addTopic(db, 'only', 'pricing');
    scenario.llm.followsAssignedStructure = false;
    scenario.llm.respond('script', {
      output: (request: LlmRequest<unknown>) =>
        toGeneratedScript({
          ...fittingScript(Number(marker(request.user, 'snapshot')), 25),
          structure_id: 'no-such-template',
          angle_type: 'common-trap',
        }),
    });

    await scenario.runOnce();

    const [video] = newVideos(scenario);
    const retry = promptsOf(scenario, 'script')[1]!;
    expect(retry).toContain(`structure_id is no-such-template but this video must follow ${video!.structure_id}`);
    expect(retry).toContain(`angle_type is common-trap but the brief chose ${video!.angle_type}`);
    expect(JSON.parse(video!.script_json!)).toMatchObject({ structure_id: video!.structure_id, angle_type: video!.angle_type });
  });

  it("feeds a brief that reuses the previous video's Angle Type back to the model", async () => {
    const { scenario, db } = await historyScenario(env);
    const previous = addTopic(db, 'previous', 'pricing', { status: 'used' });
    addTopic(db, 'next', 'scarcity');
    insertVideo(db, { topicId: previous, state: 'PUBLISHED', publishedAt: '2026-11-17T00:00:00.000Z', angleType: 'counter-intuitive' });
    scenario.llm.respond('brief', { output: cannedBrief() }); // counter-intuitive

    await scenario.runOnce();

    const [first, retry] = promptsOf(scenario, 'brief');
    expect(first).toContain('[angle_types:brand-comparison,real-world-consequence,effect-boundary,common-trap]');
    expect(retry).toContain('angle_type counter-intuitive was used by the previous video');
    expect(newVideos(scenario)).toMatchObject([{ state: 'SCRIPT_REVIEW', angle_type: 'brand-comparison' }]);
  });
});

describe('anti-repetition context', () => {
  it('shows the brief and the scriptwriter the 3 most recent videos past Gate 1, in publish order', async () => {
    const { scenario, db } = await historyScenario(env);
    const old = addTopic(db, 'old', 'pricing', { status: 'used' });
    addTopic(db, 'next', 'scarcity');
    insertVideo(db, { topicId: old, state: 'PUBLISHED', publishedAt: '2026-11-05T00:00:00.000Z', title: 'Fourth most recent' });
    insertVideo(db, { topicId: old, state: 'PUBLISHED', publishedAt: '2026-11-10T00:00:00.000Z', title: 'Third most recent' });
    insertVideo(db, {
      topicId: old,
      state: 'APPROVED',
      publishAt: '2026-11-20T00:00:00.000Z',
      approvedAt: '2026-11-16T00:00:00.000Z',
      title: 'Second most recent',
    });
    // No publish time yet: it goes out in a later slot than any scheduled video, so it is the newest.
    insertVideo(db, { topicId: old, state: 'VIDEO_REVIEW', approvedAt: '2026-11-15T00:00:00.000Z', title: 'Most recent' });
    insertVideo(db, { topicId: old, state: 'SCRIPT_REJECTED', title: 'Rejected at Gate 1' });

    await scenario.runOnce();

    for (const prompt of [promptsOf(scenario, 'brief')[0]!, promptsOf(scenario, 'script')[0]!]) {
      const shown = [...prompt.matchAll(/title: ([^|]+) \|/g)].map((match) => match[1]);
      expect(shown).toEqual(['Most recent', 'Second most recent', 'Third most recent']);
    }
  });

  it('takes an approved video without a publish time, not an earlier-approved scheduled one, as the previous video', async () => {
    const { scenario, db } = await historyScenario(env);
    const scheduled = addTopic(db, 'scheduled', 'scarcity', { status: 'in_use' });
    const unscheduled = addTopic(db, 'unscheduled', 'pricing', { status: 'in_use' });
    addTopic(db, 'pricing-ready', 'pricing');
    insertVideo(db, { topicId: scheduled, state: 'APPROVED', publishAt: '2026-11-21T00:00:00.000Z', approvedAt: '2026-11-17T00:00:00.000Z' });
    insertVideo(db, { topicId: unscheduled, state: 'VIDEO_REVIEW', approvedAt: '2026-11-16T00:00:00.000Z' });

    await scenario.runOnce();

    expect(newVideos(scenario)).toEqual([]);
  });

  it('shows as many videos as ANTI_REPETITION_N', async () => {
    const { scenario, db } = await historyScenario({ ...env, ANTI_REPETITION_N: '1' });
    const old = addTopic(db, 'old', 'pricing', { status: 'used' });
    addTopic(db, 'next', 'scarcity');
    insertVideo(db, { topicId: old, state: 'PUBLISHED', publishedAt: '2026-11-05T00:00:00.000Z', title: 'Older' });
    insertVideo(db, { topicId: old, state: 'PUBLISHED', publishedAt: '2026-11-10T00:00:00.000Z', title: 'Newer' });

    await scenario.runOnce();

    const shown = [...promptsOf(scenario, 'script')[0]!.matchAll(/title: ([^|]+) \|/g)].map((match) => match[1]);
    expect(shown).toEqual(['Newer']);
  });
});

describe('component_hash', () => {
  it('feeds back a component sequence used by one of the last 5 videos, but accepts that of the 6th', async () => {
    const { scenario, db } = await historyScenario(env);
    const categories = ['pricing', 'scarcity', 'brand-case', 'pricing', 'scarcity', 'brand-case', 'pricing'];
    for (const [i, category] of categories.entries()) addTopic(db, `topic-${i}`, category);

    await scenario.runOnce(); // video 1: the fake writer's component order 0
    await passGate1(scenario, db);
    scenario.llm.respond('script', withComponentsOf(0));
    await scenario.runOnce(); // video 2 copies video 1 first

    expect(promptsOf(scenario, 'script')[2]).toContain(
      'the scene components (BigNumberCounter > PriceDecoyCards > SplitVerdict > MythVsFact) repeat one of the last 5 videos',
    );
    expect(newVideos(scenario)[1]).toMatchObject({ state: 'SCRIPT_REVIEW' });

    for (let video = 3; video <= 6; video++) {
      await passGate1(scenario, db);
      scenario.clock.advanceMs(60_000);
      await scenario.runOnce();
    }
    await passGate1(scenario, db);
    const before = promptsOf(scenario, 'script').length;
    scenario.llm.respond('script', withComponentsOf(0));
    await scenario.runOnce(); // video 7: video 1 is now the 6th most recent

    expect(promptsOf(scenario, 'script')).toHaveLength(before + 1);
    expect(newVideos(scenario)).toHaveLength(7);
    expect(newVideos(scenario).at(-1)).toMatchObject({ state: 'SCRIPT_REVIEW' });
  });
});
