import { describe, expect, it } from 'vitest';
import { TtsError } from '../src/ports/tts.ts';
import { ExitCode } from '../src/process/exit-codes.ts';
import { buttonsOf, createScenario, type Scenario } from './harness.ts';

/**
 * Ticket 10: Azure TTS with the locked Channel Voice and Elastic Duration Fitting (ADR-0001,
 * ADR-0011, ADR-0017), through `pipeline.runOnce()` and `approver.handleUpdate()`.
 *
 * The fixture script is a 25 s video: the hook and 4 scenes, 62 words, so 4 pauses. The fake
 * voice speaks each word in `msPerWord / (1 + rate/100)` ms, so at the default 380 ms and +8%
 * the narration lasts 62 · 351.85 + 4 · 250 ≈ 22.8 s, inside the 22–28 s window.
 */
const videoRow = (scenario: Scenario) => scenario.openDb().prepare(`SELECT * FROM videos`).get() as Record<string, unknown>;

/** Runs the pipeline to Gate 1 and approves the script there. */
async function approveScript(scenario: Scenario) {
  scenario.seedFixture();
  expect((await scenario.runOnce()).exitCode).toBe(ExitCode.OK);
  const gate1 = scenario.telegram.messages.find((message) => message.replyMarkup?.kind === 'inline_keyboard')!;
  await scenario.press(buttonsOf(gate1).named(/Duyệt/));
}

describe('narration synthesis', () => {
  it('speaks the hook then each scene in one call at TTS_RATE with PAUSE_MS between them', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);

    await scenario.runOnce();

    expect(scenario.tts.requests).toHaveLength(1);
    const [request] = scenario.tts.requests;
    expect(request).toMatchObject({ pauseMs: 250, ratePct: 8 });
    expect(request!.segments).toHaveLength(5);
    expect(request!.segments[0]).toBe('Nobody buys the third plan, and that is the point.');
    expect(request!.segments[1]).toBe('In the fixture study, sixteen of a hundred shoppers picked the small plan.');
    expect(videoRow(scenario)).toMatchObject({
      state: 'VIDEO_REVIEW',
      tts_provider: 'fake-tts',
      tts_attempts: 1,
      tts_rate_pct: 8,
      pause_total_ms: 1000,
      tts_chars: 346,
    });
  });

  it('hands the renderer each scene’s start and end from the synthesized timings', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);

    await scenario.runOnce();

    const timings = scenario.renderer.requests[0]!.timings as {
      durationMs: number;
      segments: { startMs: number; endMs: number }[];
      wordBoundaries: { text: string; offsetMs: number }[];
    };
    // Hook: 10 words of 351.85 ms, then a 250 ms pause before scene 1.
    expect(timings.durationMs).toBe(22815);
    expect(timings.segments).toHaveLength(5);
    expect(timings.segments[0]).toEqual({ startMs: 0, endMs: 3769 });
    expect(timings.segments[1]!.startMs).toBe(3769);
    expect(timings.segments.at(-1)!.endMs).toBe(22815);
    expect(timings.wordBoundaries[10]).toMatchObject({ text: 'In', offsetMs: 3769 });
  });
});

const timingsOf = (scenario: Scenario) => scenario.renderer.requests[0]!.timings as { durationMs: number };

describe('Elastic Duration Fitting', () => {
  it('absorbs a small overrun by shortening the pauses, keeping the rate', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);
    // 62 · 474 / 1.08 = 27.21 s of speech + 1 s of pauses = 28.21 s, just over 28 s.
    scenario.tts.msPerWord = 474;

    await scenario.runOnce();

    expect(scenario.tts.requests.map(({ pauseMs, ratePct }) => ({ pauseMs, ratePct }))).toEqual([
      { pauseMs: 250, ratePct: 8 },
      { pauseMs: 150, ratePct: 8 },
    ]);
    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', tts_rate_pct: 8, pause_total_ms: 600, tts_chars: 692 });
    expect(timingsOf(scenario).durationMs).toBe(27811);
  });

  it('absorbs a small underrun by lengthening the pauses, keeping the rate', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);
    // 62 · 361 / 1.08 = 20.72 s of speech + 1 s of pauses = 21.72 s, just under 22 s.
    scenario.tts.msPerWord = 361;

    await scenario.runOnce();

    expect(scenario.tts.requests.at(-1)).toMatchObject({ pauseMs: 400, ratePct: 8 });
    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', tts_rate_pct: 8, pause_total_ms: 1600 });
    expect(timingsOf(scenario).durationMs).toBe(22324);
  });

  it('speeds the voice up within the band when the shortest pauses are not enough', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);
    // 62 · 480 / 1.08 = 27.56 s of speech: 28.56 s, and still 28.16 s with 150 ms pauses.
    scenario.tts.msPerWord = 480;

    await scenario.runOnce();

    // Aiming at 27.5 s: 1.08 · 27,556 / (27,500 − 600) = 1.106, so +10.6%.
    expect(scenario.tts.requests.at(-1)).toMatchObject({ pauseMs: 150, ratePct: 10.6 });
    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', tts_rate_pct: 10.6, pause_total_ms: 600 });
    expect(timingsOf(scenario).durationMs).toBe(27508);
  });

  it('fits again from the measured result when the first refit misses the window', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);
    // Pauses never come out shorter than 250 ms, so the pause-only refit (150 ms, predicted
    // 27.81 s) still measures 28.21 s; the next refit has to move the rate.
    scenario.tts.msPerWord = 474;
    scenario.tts.minPauseMs = 250;

    await scenario.runOnce();

    expect(scenario.tts.requests).toHaveLength(3);
    expect(scenario.tts.requests[1]).toMatchObject({ pauseMs: 150, ratePct: 8 });
    expect(scenario.tts.requests[2]!.ratePct).toBeGreaterThan(8);
    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', tts_rate_pct: scenario.tts.requests[2]!.ratePct });
    expect(timingsOf(scenario).durationMs).toBeLessThanOrEqual(28000);
  });

  it('slows the voice down within the band when the longest pauses are not enough', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);
    // 62 · 330 / 1.08 = 18.94 s of speech: 20.6 s even with 400 ms pauses.
    scenario.tts.msPerWord = 330;

    await scenario.runOnce();

    // Aiming at 22.5 s: 1.08 · 18,944 / (22,500 − 1,600) = 0.979, below the +4% floor.
    expect(scenario.tts.requests.at(-1)).toMatchObject({ pauseMs: 400, ratePct: 4 });
    expect(videoRow(scenario)).toMatchObject({ tts_rate_pct: 4, pause_total_ms: 1600 });
  });
});

/** The alert carries a button; the run report mentions the overrun too, without one. */
const isDurationAlert = (message: { text: string; replyMarkup?: { kind: string } }) =>
  message.replyMarkup?.kind === 'inline_keyboard' && message.text.includes('lệch cửa sổ thời lượng');

/** A fixture video whose narration lasts 33.8 s even at +12% with 150 ms pauses. */
async function overrunVideo(scenario: Scenario) {
  await approveScript(scenario);
  scenario.tts.msPerWord = 600;
  await scenario.runOnce();
}

describe('still outside the window after fitting', () => {
  it('stops at TTS_DONE without rendering, in the same bucket, and alerts with the actual duration', async () => {
    const scenario = await createScenario();

    await overrunVideo(scenario);

    // 62 · 600 / 1.12 + 4 · 150 = 33,814 ms.
    const video = videoRow(scenario);
    expect(video).toMatchObject({ state: 'TTS_DONE', target_seconds: 25, duration_ms: 33814, tts_rate_pct: 12, pause_total_ms: 600 });
    expect(scenario.renderer.requests).toEqual([]);
    const alerts = scenario.telegram.messages.filter(isDurationAlert);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.text).toContain(video.id as string);
    expect(alerts[0]!.text).toContain('33.8 s');
    expect(alerts[0]!.text).toContain('22–28 s');
    const back = buttonsOf(alerts[0]).named(/Cổng 1/);
    expect(back.callbackData).toBe(`d1r:${video.callback_nonce as string}`);
    expect(video.tg_message_id).toBe(scenario.telegram.sentMessageIdOf(alerts[0]!));
    expect(scenario.telegram.messages.at(-1)!.text).toContain('TTS_DONE');
  });

  it('neither renders nor alerts again on later runs', async () => {
    const scenario = await createScenario();
    await overrunVideo(scenario);

    await scenario.runOnce();

    expect(scenario.renderer.requests).toEqual([]);
    expect(scenario.tts.requests).toHaveLength(2);
    expect(scenario.telegram.messages.filter(isDurationAlert)).toHaveLength(1);
    expect(videoRow(scenario)).toMatchObject({ state: 'TTS_DONE' });
  });

  it('resends the alert with a fresh nonce on the next run when it was not delivered', async () => {
    const scenario = await createScenario();
    scenario.telegram.failSendsMatching(/lệch cửa sổ thời lượng/);
    await overrunVideo(scenario);
    expect(videoRow(scenario)).toMatchObject({ state: 'TTS_DONE', tg_message_id: null });
    const firstNonce = videoRow(scenario).callback_nonce;

    scenario.telegram.failSendsMatching(null);
    await scenario.runOnce();

    const video = videoRow(scenario);
    const [alert] = scenario.telegram.messages.filter(isDurationAlert);
    expect(video.callback_nonce).not.toBe(firstNonce);
    expect(video.tg_message_id).toBe(scenario.telegram.sentMessageIdOf(alert!));
    expect(buttonsOf(alert).named(/Cổng 1/).callbackData).toBe(`d1r:${video.callback_nonce as string}`);
    expect(scenario.tts.requests).toHaveLength(2);
    expect(scenario.renderer.requests).toEqual([]);
  });
});

describe('Azure failures', () => {
  const HOUR = 60 * 60 * 1000;

  it('parks the video in FAILED_TTS at once when the key is refused, keeping the approved script', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);
    const script = videoRow(scenario).script_json;
    scenario.tts.failNext(new TtsError('auth', 'Azure refused the key (401)'));

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_TTS', script_json: script });
    expect(videoRow(scenario).error).toMatch(/401/);
    expect(scenario.tts.requests).toHaveLength(1);
  });

  it('retries a transient failure with backoff inside the run', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);
    scenario.tts.failNext(new TtsError('transient', 'HTTP 503'), new TtsError('transient', 'HTTP 503'));

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', tts_attempts: 1 });
    expect(scenario.tts.requests).toHaveLength(3);
    expect(scenario.clock.sleeps).toEqual([2000, 4000]);
  });

  it('leaves the video approved for the next run when Azure is still down after the backoff', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);
    scenario.tts.failAlways(new TtsError('transient', 'HTTP 503'));

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_APPROVED', tts_attempts: 1 });
    expect(scenario.tts.requests).toHaveLength(3);
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/Azure.*thử lại/);

    scenario.tts.failAlways(null);
    scenario.clock.advanceMs(15 * 60 * 1000);
    await scenario.runOnce();

    // A retry after a transient failure is the same attempt (operator decision, ADR-0001 addendum).
    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', tts_attempts: 1 });
  });

  it('parks the video in FAILED_TTS once Azure has failed for 6 hours', async () => {
    const scenario = await createScenario();
    await approveScript(scenario);
    scenario.tts.failAlways(new TtsError('transient', 'HTTP 503'));

    await scenario.runOnce();
    scenario.clock.advanceMs(5.9 * HOUR);
    await scenario.runOnce();
    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_APPROVED' });

    scenario.clock.advanceMs(0.2 * HOUR);
    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_TTS', tts_attempts: 1 });
    expect(videoRow(scenario).error).toMatch(/503/);
    expect(scenario.telegram.messages.at(-1)!.text).toContain('FAILED_TTS');
  });
});

describe('returning an overrun video to Gate 1', () => {
  it('moves it back to SCRIPT_REVIEW in the same bucket and resends Gate 1 with the Edit Sheet', async () => {
    const scenario = await createScenario();
    await overrunVideo(scenario);
    const [alert] = scenario.telegram.messages.filter(isDurationAlert);
    const sentBefore = scenario.telegram.messages.length;

    await scenario.press(buttonsOf(alert).named(/Cổng 1/));

    const video = videoRow(scenario);
    expect(video).toMatchObject({ state: 'SCRIPT_REVIEW', target_seconds: 25 });
    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toMatch(/Cổng 1/);
    expect(scenario.telegram.markupEdits.at(-1)).toMatchObject({ messageId: scenario.telegram.sentMessageIdOf(alert!) });
    const sent = scenario.telegram.messages.slice(sentBefore);
    const gate1 = sent.find((message) => message.text.includes('Cổng 1 · Duyệt kịch bản'));
    expect(gate1).toBeDefined();
    expect(buttonsOf(gate1).named(/Duyệt/).callbackData).toBe(`s1a:${video.callback_nonce as string}`);
    expect(video.tg_message_id).toBe(scenario.telegram.sentMessageIdOf(gate1!));
    expect(sent.some((message) => message.replyMarkup?.kind === 'force_reply')).toBe(true);
    const log = scenario.openDb().prepare(`SELECT from_state, to_state FROM state_log ORDER BY id DESC LIMIT 1`).get();
    expect(log).toEqual({ from_state: 'TTS_DONE', to_state: 'SCRIPT_REVIEW' });
  });

  it('acts once when the button is pressed twice', async () => {
    const scenario = await createScenario();
    await overrunVideo(scenario);
    const back = buttonsOf(scenario.telegram.messages.filter(isDurationAlert)[0]).named(/Cổng 1/);

    await scenario.press(back);
    await scenario.press(back);

    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toBe('Nút đã hết hạn');
    const returns = scenario.openDb().prepare(`SELECT COUNT(*) FROM state_log WHERE to_state = 'SCRIPT_REVIEW'`).pluck().get();
    expect(returns).toBe(2); // the first Gate 1 send, and one return
  });

  it('synthesizes again once the script is approved again', async () => {
    const scenario = await createScenario();
    await overrunVideo(scenario);
    await scenario.press(buttonsOf(scenario.telegram.messages.filter(isDurationAlert)[0]).named(/Cổng 1/));
    const gate1 = scenario.telegram.messages.filter((message) => message.text.includes('Cổng 1 · Duyệt kịch bản')).at(-1);
    scenario.tts.msPerWord = 380;

    await scenario.press(buttonsOf(gate1).named(/Duyệt/));
    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', tts_rate_pct: 8, pause_total_ms: 1000 });
    expect(scenario.renderer.requests).toHaveLength(1);
  });
});

describe('Azure character usage', () => {
  const azureChars = (scenario: Scenario, period: string) =>
    scenario.openDb().prepare(`SELECT used FROM usage_counters WHERE period = ? AND name = 'azure_chars'`).pluck().get(period);

  it('counts every synthesized character, the fitting re-synthesis included, into this month', async () => {
    const scenario = await createScenario();
    scenario.openWritableDb().prepare(`INSERT INTO usage_counters (period, name, used) VALUES ('2026-11', 'azure_chars', 1000)`).run();
    await approveScript(scenario);
    scenario.tts.msPerWord = 474;

    await scenario.runOnce();

    // Two calls of the 346-character narration.
    expect(azureChars(scenario, '2026-11')).toBe(1692);
  });

  it('alerts once the month crosses 80% of the 500,000 free characters', async () => {
    const scenario = await createScenario();
    scenario.openWritableDb().prepare(`INSERT INTO usage_counters (period, name, used) VALUES ('2026-11', 'azure_chars', 399900)`).run();
    await approveScript(scenario);

    await scenario.runOnce();

    expect(azureChars(scenario, '2026-11')).toBe(400246);
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/Azure.*400[.,]246.*500[.,]000.*80%/);
  });

  it('repeats the warning on each later synthesis while the month stays past 80%', async () => {
    const scenario = await createScenario();
    scenario.openWritableDb().prepare(`INSERT INTO usage_counters (period, name, used) VALUES ('2026-11', 'azure_chars', 400000)`).run();
    await approveScript(scenario);

    await scenario.runOnce();

    expect(azureChars(scenario, '2026-11')).toBe(400346);
    // A lost run report must not lose the warning, so it repeats rather than firing once.
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/Azure.*400[.,]346.*80%/);
  });
});
