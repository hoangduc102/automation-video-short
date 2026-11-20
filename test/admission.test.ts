import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { LlmError } from '../src/ports/llm.ts';
import { ExitCode } from '../src/process/exit-codes.ts';
import { FakeRandomSource } from './fakes/fake-random.ts';
import type { Scenario } from './harness.ts';
import { addTopic, historyScenario as admissionScenario, insertVideo, newVideos, passGate1 } from './pipeline-history.ts';

/**
 * Stands in for the other process: from a worker thread (the SQLite busy wait would block
 * this one), takes `BEGIN IMMEDIATE`, inserts a video in `SCRIPT_REVIEW` for `topicId`, holds
 * the uncommitted row for `ms`, then commits. Resolves once the lock is held.
 */
async function draftInAnotherProcess(file: string, topicId: number, ms: number): Promise<{ committed: Promise<void> }> {
  const worker = new Worker(
    `const { workerData, parentPort } = require('node:worker_threads');
     const Database = require(workerData.modulePath);
     const db = new Database(workerData.file);
     db.exec('BEGIN IMMEDIATE');
     db.prepare(\`INSERT INTO videos (id, topic_id, state, state_updated_at, block_no, target_seconds, tg_message_id, created_at)
                 VALUES ('existingother', ?, 'SCRIPT_REVIEW', '2026-11-18T03:00:00.000Z', 0, 25, 1, '2026-11-18T03:00:00.000Z')\`)
       .run(workerData.topicId);
     parentPort.postMessage('locked');
     Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.ms);
     db.exec('COMMIT');
     db.close();`,
    { eval: true, workerData: { file, topicId, ms, modulePath: createRequire(import.meta.url).resolve('better-sqlite3') } },
  );
  const committed = new Promise<void>((resolve, reject) => {
    worker.once('error', reject);
    worker.once('exit', () => resolve());
  });
  await new Promise<void>((resolve, reject) => {
    worker.once('message', () => resolve());
    worker.once('error', reject);
  });
  return { committed };
}

describe('admission: one BEGIN IMMEDIATE transaction', () => {
  it('re-checks the rules inside its write transaction, so a draft committed meanwhile by another process wins', async () => {
    const { scenario, db } = await admissionScenario({ WARMUP_MODE: 'false', MAX_IN_FLIGHT: '5', WEEKLY_TARGET: '9' });
    const other = addTopic(db, 'other-process', 'scarcity', { status: 'in_use' });
    addTopic(db, 'ready', 'pricing');
    // Long enough to outlast run-once up to admission, well inside busy_timeout (5 s).
    const draft = await draftInAnotherProcess(join(scenario.dataDir, 'system.db'), other, 1500);

    await scenario.runOnce();
    await draft.committed;

    // The check before the health check saw no draft (the row was not committed yet), so the
    // run went on to admission; admission waited for the write lock and then refused.
    expect(scenario.llm.healthChecks).toHaveLength(1);
    expect(scenario.llm.calls.filter((call) => call.purpose === 'brief')).toEqual([]);
    expect(newVideos(scenario)).toEqual([]);
    const states = scenario.openDb().prepare(`SELECT id, state FROM videos ORDER BY id`).all();
    expect(states).toEqual([{ id: 'existingother', state: 'SCRIPT_REVIEW' }]);
  });
});

describe('admission: WIP and In-Flight limits', () => {
  it('admits nothing while MAX_IN_FLIGHT videos are in flight, Parked Failures included', async () => {
    const { scenario, db } = await admissionScenario({ WARMUP_MODE: 'false', MAX_IN_FLIGHT: '2', WEEKLY_TARGET: '9' });
    const topic = addTopic(db, 'in-flight-a', 'pricing');
    addTopic(db, 'ready-b', 'scarcity');
    insertVideo(db, { topicId: topic, state: 'VIDEO_REVIEW', approvedAt: '2026-11-17T00:00:00.000Z' });
    insertVideo(db, { topicId: topic, state: 'FAILED_RENDER', approvedAt: '2026-11-16T00:00:00.000Z' });

    expect((await scenario.runOnce()).exitCode).toBe(ExitCode.OK);

    expect(newVideos(scenario)).toEqual([]);
    expect(scenario.llm.calls).toEqual([]);
  });

  it('admits a video once in-flight work drops below MAX_IN_FLIGHT, Terminal States not counting', async () => {
    const { scenario, db } = await admissionScenario({ WARMUP_MODE: 'false', MAX_IN_FLIGHT: '2', WEEKLY_TARGET: '9' });
    const topic = addTopic(db, 'in-flight-a', 'pricing');
    addTopic(db, 'ready-b', 'scarcity');
    insertVideo(db, { topicId: topic, state: 'VIDEO_REVIEW', approvedAt: '2026-11-17T00:00:00.000Z' });
    insertVideo(db, { topicId: topic, state: 'VIDEO_REJECTED', approvedAt: '2026-11-16T00:00:00.000Z' });
    insertVideo(db, { topicId: topic, state: 'FAILED_LLM' });

    await scenario.runOnce();

    expect(newVideos(scenario)).toMatchObject([{ slug: 'ready-b', state: 'SCRIPT_REVIEW' }]);
  });

  it('narrows the In-Flight limit to 1 in the Warmup Period', async () => {
    const { scenario, db } = await admissionScenario({ WARMUP_MODE: 'true', MAX_IN_FLIGHT: '2', WEEKLY_TARGET: '9' });
    const topic = addTopic(db, 'in-flight-a', 'pricing');
    addTopic(db, 'ready-b', 'scarcity');
    insertVideo(db, { topicId: topic, state: 'APPROVED', approvedAt: '2026-11-17T00:00:00.000Z', publishAt: '2026-11-19T00:00:00.000Z' });

    await scenario.runOnce();

    expect(newVideos(scenario)).toEqual([]);
  });

  it('keeps at most one video in the scripting phase even below MAX_IN_FLIGHT', async () => {
    const { scenario, db } = await admissionScenario({ WARMUP_MODE: 'false', MAX_IN_FLIGHT: '5', WEEKLY_TARGET: '9' });
    const topic = addTopic(db, 'in-review-a', 'pricing');
    addTopic(db, 'ready-b', 'scarcity');
    insertVideo(db, { topicId: topic, state: 'SCRIPT_REVIEW' });

    await scenario.runOnce();

    expect(newVideos(scenario)).toEqual([]);
  });
});

describe('admission: Weekly Commitment in PUBLISH_TIMEZONE weeks', () => {
  const env = { WARMUP_MODE: 'false', MAX_IN_FLIGHT: '5', WEEKLY_TARGET: '2' };
  const lastReport = (scenario: Scenario) => scenario.telegram.messages.at(-1)?.text ?? '';

  it('counts a video published late on the Sunday that ends EDT in that New York week', async () => {
    const { scenario, db } = await admissionScenario(env);
    const published = addTopic(db, 'published-a', 'pricing', { status: 'used' });
    addTopic(db, 'ready-b', 'scarcity');
    // Mon 26 Oct 00:30 EDT and Sun 1 Nov 23:30 EST: both in the week of Mon 26 Oct.
    insertVideo(db, { topicId: published, state: 'PUBLISHED', publishedAt: '2026-10-26T04:30:00.000Z' });
    insertVideo(db, { topicId: published, state: 'PUBLISHED', publishedAt: '2026-11-02T04:30:00.000Z' });
    scenario.clock.set('2026-11-02T04:45:00.000Z'); // Sun 1 Nov 23:45 EST

    await scenario.runOnce();

    expect(newVideos(scenario)).toEqual([]);
    expect(lastReport(scenario)).toContain('tuần này đã đủ WEEKLY_TARGET');

    scenario.clock.set('2026-11-02T05:00:00.000Z'); // Mon 2 Nov 00:00 EST: a new week
    await scenario.runOnce();

    expect(newVideos(scenario)).toMatchObject([{ slug: 'ready-b', state: 'SCRIPT_REVIEW' }]);
  });

  it('starts the week at Monday 00:00 EDT after the spring change, counting scheduled videos by publish_at', async () => {
    const { scenario, db } = await admissionScenario(env);
    const published = addTopic(db, 'published-a', 'pricing', { status: 'used' });
    addTopic(db, 'ready-b', 'scarcity');
    // Mon 2 Mar 00:30 EST and Sun 8 Mar 23:55 EDT: the previous week.
    insertVideo(db, { topicId: published, state: 'PUBLISHED', publishedAt: '2026-03-02T05:30:00.000Z' });
    insertVideo(db, { topicId: published, state: 'PUBLISHED', publishedAt: '2026-03-09T03:55:00.000Z' });
    // Sun 15 Mar 19:00 EDT: this week.
    insertVideo(db, { topicId: published, state: 'APPROVED', publishAt: '2026-03-15T23:00:00.000Z', approvedAt: '2026-03-08T00:00:00.000Z' });
    scenario.clock.set('2026-03-09T04:15:00.000Z'); // Mon 9 Mar 00:15 EDT

    await scenario.runOnce();

    expect(newVideos(scenario)).toMatchObject([{ slug: 'ready-b' }]);
  });

  it('counts in-flight videos without a publish time and ignores rejected or failed ones', async () => {
    const { scenario, db } = await admissionScenario({ ...env, WEEKLY_TARGET: '1' });
    const topic = addTopic(db, 'reviewed-a', 'pricing', { status: 'used' });
    addTopic(db, 'ready-b', 'scarcity');
    insertVideo(db, { topicId: topic, state: 'VIDEO_REJECTED', publishedAt: '2026-11-17T00:00:00.000Z' });
    insertVideo(db, { topicId: topic, state: 'EXPIRED', publishAt: '2026-11-18T00:00:00.000Z' });
    const waiting = insertVideo(db, { topicId: topic, state: 'FAILED_TTS', approvedAt: '2026-11-17T00:00:00.000Z' });

    await scenario.runOnce();
    expect(newVideos(scenario)).toEqual([]);

    db.prepare(`UPDATE videos SET state = 'ABANDONED' WHERE id = ?`).run(waiting);
    await scenario.runOnce();
    expect(newVideos(scenario)).toMatchObject([{ slug: 'ready-b' }]);
  });
});

describe('admission: Permuted Block Duration Buckets', () => {
  const env = { WARMUP_MODE: 'false', MAX_IN_FLIGHT: '9', WEEKLY_TARGET: '9', DURATION_BUCKETS: '25,35,50' };

  it('gives each block of three videos a permutation of 25, 35 and 50 and then opens the next block', async () => {
    const { scenario, db } = await admissionScenario(env);
    for (const [i, category] of ['pricing', 'scarcity', 'brand-case', 'pricing', 'scarcity', 'brand-case'].entries()) {
      addTopic(db, `topic-${i}`, category);
    }

    for (let i = 0; i < 6; i++) {
      await scenario.runOnce();
      await passGate1(scenario, db);
    }

    const videos = newVideos(scenario);
    expect(videos.map((video) => video.state)).toEqual(Array(6).fill('VIDEO_REVIEW'));
    const block = (no: number) => videos.filter((video) => video.block_no === no).map((video) => video.target_seconds).sort();
    expect(block(0)).toEqual([25, 35, 50]);
    expect(block(1)).toEqual([25, 35, 50]);
  });

  it('draws the order at random', async () => {
    const firstBuckets = new Set<number>();
    for (let seed = 1; seed <= 8; seed++) {
      const { scenario, db } = await admissionScenario(env);
      scenario.random = new FakeRandomSource(seed);
      addTopic(db, 'only', 'pricing');
      await scenario.runOnce();
      firstBuckets.add(newVideos(scenario)[0]!.target_seconds);
    }
    expect(firstBuckets.size).toBeGreaterThan(1);
  });

  it('returns the slot of a video that ended unpublished to its block, before any later block, but keeps a Parked Failure slot', async () => {
    const { scenario, db } = await admissionScenario(env);
    const old = addTopic(db, 'old', 'pricing', { status: 'used' });
    addTopic(db, 'next-a', 'scarcity');
    addTopic(db, 'next-b', 'brand-case');
    insertVideo(db, { topicId: old, state: 'PUBLISHED', blockNo: 0, targetSeconds: 25, publishedAt: '2026-11-10T00:00:00.000Z' });
    insertVideo(db, { topicId: old, state: 'SCRIPT_REJECTED', blockNo: 0, targetSeconds: 35 });
    insertVideo(db, { topicId: old, state: 'FAILED_RENDER', blockNo: 0, targetSeconds: 50, approvedAt: '2026-11-11T00:00:00.000Z' });
    insertVideo(db, { topicId: old, state: 'VIDEO_REVIEW', blockNo: 1, targetSeconds: 25, approvedAt: '2026-11-12T00:00:00.000Z' });

    await scenario.runOnce();
    expect(newVideos(scenario)).toMatchObject([{ block_no: 0, target_seconds: 35, state: 'SCRIPT_REVIEW' }]);

    await passGate1(scenario, db);
    await scenario.runOnce();
    expect(newVideos(scenario)[1]).toMatchObject({ block_no: 1 });
    expect([35, 50]).toContain(newVideos(scenario)[1]!.target_seconds);
  });
});

describe('admission: weighted Topic choice', () => {
  const env = { WARMUP_MODE: 'false', MAX_IN_FLIGHT: '5', WEEKLY_TARGET: '9' };
  const lastReport = (scenario: Scenario) => scenario.telegram.messages.at(-1)?.text ?? '';

  it("never repeats the previous video's category, and waits when only that category is ready", async () => {
    const { scenario, db } = await admissionScenario(env);
    const previous = addTopic(db, 'previous', 'pricing', { status: 'used' });
    const older = addTopic(db, 'older', 'scarcity', { status: 'used' });
    addTopic(db, 'pricing-ready', 'pricing');
    insertVideo(db, { topicId: older, state: 'PUBLISHED', publishedAt: '2026-11-15T00:00:00.000Z' });
    insertVideo(db, { topicId: previous, state: 'PUBLISHED', publishedAt: '2026-11-17T00:00:00.000Z' });

    await scenario.runOnce();
    expect(newVideos(scenario)).toEqual([]);
    expect(lastReport(scenario)).toContain('không còn Ready Topic nào ngoài danh mục của video trước');

    addTopic(db, 'scarcity-ready', 'scarcity');
    await scenario.runOnce();
    expect(newVideos(scenario)).toMatchObject([{ slug: 'scarcity-ready' }]);
  });

  it('skips used, blocked, in-use and cooling-down Topics', async () => {
    const { scenario, db } = await admissionScenario(env);
    addTopic(db, 'used', 'pricing', { status: 'used' });
    addTopic(db, 'blocked', 'pricing', { status: 'blocked' });
    addTopic(db, 'in-use', 'pricing', { status: 'in_use' });
    addTopic(db, 'cooling', 'scarcity', { cooldownUntil: '2026-11-18T03:00:01.000Z' });
    addTopic(db, 'cooled', 'brand-case', { cooldownUntil: '2026-11-18T03:00:00.000Z' });

    await scenario.runOnce();

    expect(newVideos(scenario)).toMatchObject([{ slug: 'cooled' }]);
  });

  it('picks categories in proportion to TOPIC_CATEGORY_WEIGHTS, never one weighted 0', async () => {
    const { scenario, db } = await admissionScenario({ ...env, TOPIC_CATEGORY_WEIGHTS: 'pricing:3, scarcity:1, brand-case:0' });
    addTopic(db, 'p', 'pricing');
    addTopic(db, 's', 'scarcity');
    addTopic(db, 'b', 'brand-case');
    // Every brief fails, so each run ends in FAILED_LLM and leaves the next admission unconstrained.
    scenario.llm.answerAlways('brief', () => {
      throw new LlmError('other', 'brief refused');
    });

    for (let i = 0; i < 120; i++) {
      await scenario.runOnce();
      db.prepare(`UPDATE topics SET fail_count = 0`).run();
    }

    const picks = newVideos(scenario).map((video) => video.category);
    expect(picks).toHaveLength(120);
    expect(picks.filter((category) => category === 'brand-case')).toEqual([]);
    // 3:1 of 120 is 90:30; the bounds are about four standard deviations wide.
    expect(picks.filter((category) => category === 'pricing').length).toBeGreaterThanOrEqual(72);
    expect(picks.filter((category) => category === 'pricing').length).toBeLessThanOrEqual(108);
  });

  it('refuses a malformed TOPIC_CATEGORY_WEIGHTS at startup', async () => {
    const { scenario } = await admissionScenario({ ...env, TOPIC_CATEGORY_WEIGHTS: 'pricing=3' });

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    expect(scenario.logLines.join('\n')).toMatch(/TOPIC_CATEGORY_WEIGHTS/);
  });
});
