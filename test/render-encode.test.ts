import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ExitCode } from '../src/process/exit-codes.ts';
import type { RenderPlan } from '../src/render/render-plan.ts';
import { buttonsOf, createScenario, TEST_AUDIO_ROWS, writeLicenses, type Scenario } from './harness.ts';

const videoRow = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT * FROM videos`).get() as Record<string, unknown>;

/** Scripts the fixture to Gate 1 and approves it, so the next run produces the video. */
async function approveFixture(scenario: Scenario): Promise<void> {
  scenario.seedFixture();
  expect((await scenario.runOnce()).exitCode).toBe(ExitCode.OK);
  const gate1 = scenario.telegram.messages.find((message) => message.replyMarkup?.kind === 'inline_keyboard');
  await scenario.press(buttonsOf(gate1).named(/Duyệt/));
}

const planOf = (scenario: Scenario): RenderPlan => scenario.renderer.requests[0]!.plan;

describe('render plan: 3-zone Short with karaoke captions', () => {
  it('lays out the hook and every scene back to back over the whole narration at 1080x1920, 30 FPS', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);

    await scenario.runOnce();

    const plan = planOf(scenario);
    expect(plan).toMatchObject({ width: 1080, height: 1920, fps: 30 });
    // FakeTts at +8%: 62 words of ~351.85 ms plus 4 pauses of 250 ms = 22 815 ms → 685 frames.
    expect(plan.durationInFrames).toBe(685);
    expect(plan.header).toEqual({ category: 'pricing', title: 'The useless option that sells the middle plan' });
    expect(plan.scenes.map((scene) => scene.content.component)).toEqual([
      'Hook',
      'BigNumberCounter',
      'Headline',
      'SplitVerdict',
      'Headline',
    ]);
    expect(plan.scenes[0]!.startFrame).toBe(0);
    expect(plan.scenes.at(-1)!.endFrame).toBe(plan.durationInFrames);
    for (const [index, scene] of plan.scenes.entries()) {
      if (index > 0) expect(scene.startFrame).toBe(plan.scenes[index - 1]!.endFrame);
    }
  });

  it('carries the data of the two implemented components and falls back to the headline for the others', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);

    await scenario.runOnce();

    const [hook, counter, decoy, verdict] = planOf(scenario).scenes.map((scene) => scene.content);
    expect(hook).toEqual({ component: 'Hook', text: 'Nobody buys the third plan, and that is the point.' });
    expect(counter).toEqual({ component: 'BigNumberCounter', headline: '16 of 100 picked small', value: 16, label: 'of 100 shoppers' });
    // PriceDecoyCards arrives with the component library (ticket 12).
    expect(decoy).toEqual({ component: 'Headline', headline: 'A worse third plan' });
    expect(verdict).toEqual({
      component: 'SplitVerdict',
      headline: 'The new reference point',
      left: { label: 'Price alone' },
      right: { label: 'Vs the decoy' },
      winner: 'right',
    });
  });

  it('says so in the run report when an implemented component’s data does not fit and the headline is shown', async () => {
    const scenario = await createScenario();
    scenario.seedFixture((script) => {
      script.scenes[2]!.data = { left: { label: 'Price alone' }, right: { label: 'Vs the decoy' }, winner: 'middle' };
      return script;
    });
    expect((await scenario.runOnce()).exitCode).toBe(ExitCode.OK);
    const gate1 = scenario.telegram.messages.find((message) => message.replyMarkup?.kind === 'inline_keyboard');
    await scenario.press(buttonsOf(gate1).named(/Duyệt/));

    await scenario.runOnce();

    expect(planOf(scenario).scenes[3]!.content).toEqual({ component: 'Headline', headline: 'The new reference point' });
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/Cảnh 3: dữ liệu SplitVerdict không hợp lệ, hiện headline/);
    expect(videoRow(scenario).state).toBe('VIDEO_REVIEW');
  });

  it('splits each scene’s words into caption lines of 3–4 words that never span two scenes', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);

    await scenario.runOnce();

    const plan = planOf(scenario);
    const lines = plan.captions.map((line) => line.words.map((word) => word.text).join(' '));
    expect(lines.slice(0, 7)).toEqual([
      'Nobody buys the third',
      'plan, and that',
      'is the point.',
      'In the fixture study,',
      'sixteen of a',
      'hundred shoppers picked',
      'the small plan.',
    ]);
    for (const line of plan.captions) {
      expect(line.words.length).toBeGreaterThanOrEqual(3);
      expect(line.words.length).toBeLessThanOrEqual(4);
      const scene = plan.scenes.find((candidate) => candidate.startFrame <= line.startFrame && line.startFrame < candidate.endFrame)!;
      expect(line.endFrame).toBeLessThanOrEqual(scene.endFrame);
    }
    expect(plan.captions.flatMap((line) => line.words).length).toBe(62);
  });

  it('times each caption word from its Word Boundary, so the active word follows the voice', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);

    await scenario.runOnce();

    const [first, second] = planOf(scenario).captions;
    // Words 352 ms apart: frames 0, 11, 21, 32; the line lasts until the next one starts.
    expect(first!.words.map((word) => [word.startFrame, word.endFrame])).toEqual([
      [0, 11],
      [11, 21],
      [21, 32],
      [32, 42],
    ]);
    expect(first).toMatchObject({ startFrame: 0, endFrame: 42 });
    expect(second!.startFrame).toBe(42);
  });
});

describe('audio mix: licensed music under the narration, SFX at scene transitions', () => {
  it('mixes the narration with the licensed music and a whoosh at each scene start, then encodes that mix', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);

    await scenario.runOnce();

    const pending = join(scenario.dataDir, 'pending', videoRow(scenario).id as string);
    const whoosh = join(scenario.assetsDir, 'audio', 'sfx', 'test-whoosh.wav');
    expect(scenario.encoder.mixes).toEqual([
      {
        narrationPath: join(pending, 'narration.wav'),
        musicPath: join(scenario.assetsDir, 'audio', 'music', 'test-ambient.wav'),
        // Scenes 1–4 start after the hook and each scene plus a 250 ms pause.
        sfx: [3769, 8593, 13417, 18593].map((atMs) => ({ atMs, path: whoosh })),
        outputPath: join(pending, 'mix.wav'),
      },
    ]);
    expect(scenario.encoder.encodes[0]).toMatchObject({ audioPath: join(pending, 'mix.wav'), videoPath: join(pending, 'render.mp4') });
  });
});

describe('audio assets: only licensed, human-created files (ADR-0006)', () => {
  const cases: [string, (scenario: Scenario) => void, RegExp][] = [
    [
      'an audio file has no row in assets/LICENSES.md',
      (scenario) => writeFileSync(join(scenario.assetsDir, 'audio', 'sfx', 'unlisted-pop.wav'), 'x'),
      /audio\/sfx\/unlisted-pop\.wav has no row in assets\/LICENSES\.md/,
    ],
    [
      'an asset is AI-generated',
      (scenario) => writeLicenses(scenario.assetsDir, [TEST_AUDIO_ROWS[0], TEST_AUDIO_ROWS[1].replace('| no |', '| yes |')]),
      /audio\/sfx\/test-whoosh\.wav is marked ai_generated=yes/,
    ],
    [
      'a listed file is missing',
      (scenario) => rmSync(join(scenario.assetsDir, 'audio', 'music', 'test-ambient.wav')),
      /audio\/music\/test-ambient\.wav is listed in assets\/LICENSES\.md but missing/,
    ],
    [
      'a row has no license',
      (scenario) => writeLicenses(scenario.assetsDir, [TEST_AUDIO_ROWS[0].replace('CC0-1.0', ''), TEST_AUDIO_ROWS[1]]),
      /audio\/music\/test-ambient\.wav has no license/,
    ],
    [
      'there is no music',
      (scenario) => {
        rmSync(join(scenario.assetsDir, 'audio', 'music', 'test-ambient.wav'));
        writeLicenses(scenario.assetsDir, [TEST_AUDIO_ROWS[1]]);
      },
      /no music track/,
    ],
    [
      'a row points outside assets/audio',
      (scenario) => writeLicenses(scenario.assetsDir, [...TEST_AUDIO_ROWS, TEST_AUDIO_ROWS[1].replace('audio/sfx/test-whoosh.wav', '../secrets/x.wav')]),
      /\.\.\/secrets\/x\.wav must be a file under audio\//,
    ],
  ];

  it.each(cases)('refuses to run when %s, before doing any work', async (_name, breakAssets, message) => {
    const scenario = await createScenario();
    scenario.seedFixture();
    breakAssets(scenario);

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    expect(scenario.logLines.join('\n')).toMatch(message);
    expect(scenario.openDb().prepare(`SELECT COUNT(*) FROM videos`).pluck().get()).toBe(0);
    expect(scenario.llm.calls).toEqual([]);
  });
});

const MB = 1_000_000;

describe('encode size ceiling and Telegram proxy (plan §8)', () => {
  it('sends the original to Gate 2 and makes no proxy when it fits TELEGRAM_MAX_MB', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);
    scenario.encoder.nextEncodesWrite(44 * MB);

    await scenario.runOnce();

    const pending = join(scenario.dataDir, 'pending', videoRow(scenario).id as string);
    expect(scenario.encoder.encodes).toHaveLength(1);
    expect(scenario.encoder.proxies).toEqual([]);
    expect(scenario.telegram.videos.at(-1)).toMatchObject({ filePath: join(pending, 'final.mp4') });
  });

  it('re-encodes at a lower maxrate when the file exceeds 45 MB and keeps the smaller file', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);
    scenario.encoder.nextEncodesWrite(60 * MB, 40 * MB);

    await scenario.runOnce();

    // 4500 kbps × 45/60 with a 10% margin.
    expect(scenario.encoder.encodes.map((encode) => encode.maxrateKbps)).toEqual([4500, 3037]);
    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', file_bytes: 40 * MB });
    expect(scenario.encoder.proxies).toEqual([]);
  });

  it('fails the render attempt when the file is still above 45 MB after two re-encodes', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);
    scenario.encoder.nextEncodesWrite(60 * MB, 50 * MB, 47 * MB);

    await scenario.runOnce();

    expect(scenario.encoder.encodes).toHaveLength(3);
    expect(videoRow(scenario)).toMatchObject({ state: 'TTS_DONE', render_attempts: 1 });
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/Render lỗi .*47\.0 MB.*45 MB/);
    expect(scenario.telegram.videos).toEqual([]);
  });

  it('resends the original when TELEGRAM_MAX_MB was lowered after the render, never a missing proxy', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);
    scenario.encoder.nextEncodesWrite(30 * MB);
    scenario.telegram.failSendsMatching(/Cổng 2/);
    await scenario.runOnce();

    scenario.env.TELEGRAM_MAX_MB = '20';
    scenario.telegram.failSendsMatching(null);
    await scenario.runOnce();

    const pending = join(scenario.dataDir, 'pending', videoRow(scenario).id as string);
    expect(scenario.telegram.videos).toHaveLength(1);
    expect(scenario.telegram.videos[0]).toMatchObject({ filePath: join(pending, 'final.mp4') });
  });

  it('sends a 540p proxy to Gate 2 when the original exceeds TELEGRAM_MAX_MB, also on a resend', async () => {
    const scenario = await createScenario();
    scenario.env.TELEGRAM_MAX_MB = '20';
    await approveFixture(scenario);
    scenario.encoder.nextEncodesWrite(30 * MB);
    scenario.telegram.failSendsMatching(/Cổng 2/);

    await scenario.runOnce();
    scenario.telegram.failSendsMatching(null);
    await scenario.runOnce();

    const pending = join(scenario.dataDir, 'pending', videoRow(scenario).id as string);
    expect(scenario.encoder.proxies).toEqual([
      { sourcePath: join(pending, 'final.mp4'), outputPath: join(pending, 'proxy.mp4'), width: 540 },
    ]);
    const [gate2] = scenario.telegram.videos;
    expect(gate2).toMatchObject({ filePath: join(pending, 'proxy.mp4') });
    expect(gate2!.caption).toMatch(/bản xem trước 540p/);
    // The original stays the file of record: its size, and what YouTube will receive.
    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', file_bytes: 30 * MB });
  });
});

describe('pre-render resource check (plan §9)', () => {
  it('skips the render with a notice while free RAM is below MIN_FREE_RAM_MB, then renders once there is room', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);
    scenario.systemProbe.freeMemory = 2_500;

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'TTS_DONE', render_attempts: 0 });
    expect(scenario.renderer.requests).toEqual([]);
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/Bỏ qua render.*RAM trống 2500 MB, dưới MIN_FREE_RAM_MB=3000/);

    scenario.systemProbe.freeMemory = 8_000;
    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', tts_attempts: 1, render_attempts: 1 });
  });

  it('skips the render with a notice while free disk is below MIN_FREE_DISK_GB', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);
    scenario.systemProbe.freeDisk = 3.2;

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'TTS_DONE', render_attempts: 0 });
    expect(scenario.renderer.requests).toEqual([]);
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/Bỏ qua render.*đĩa trống 3\.2 GB, dưới MIN_FREE_DISK_GB=5/);
  });
});

describe('render failures: retried once on the next run, then FAILED_RENDER (ADR-0001, ADR-0014)', () => {
  it('returns a failed render to TTS_DONE and the next run renders it again', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);
    scenario.renderer.failNext(new Error('render timed out after 1200 s; browser killed'));

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'TTS_DONE', render_attempts: 1 });
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/Render lỗi .*timed out.*lượt sau thử lại \(lần 2\/2\)/);

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', render_attempts: 2 });
    expect(scenario.renderer.requests).toHaveLength(2);
    expect(scenario.tts.requests).toHaveLength(1);
  });

  it('parks the video in FAILED_RENDER when the second attempt fails too', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);
    scenario.renderer.failNext(new Error('browser crashed'), new Error('browser crashed again'));

    await scenario.runOnce();
    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_RENDER', render_attempts: 2 });
    expect(videoRow(scenario).error).toMatch(/browser crashed again/);
    expect(scenario.telegram.messages.at(-1)!.text).toContain('FAILED_RENDER');
  });

  it('treats a failed audio mix as a failed render attempt', async () => {
    const scenario = await createScenario();
    await approveFixture(scenario);
    scenario.encoder.failNextMix(new Error('ffmpeg failed: sidechaincompress'), new Error('ffmpeg failed: sidechaincompress'));

    await scenario.runOnce();
    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_RENDER', render_attempts: 2 });
    expect(scenario.telegram.videos).toEqual([]);
  });
});
