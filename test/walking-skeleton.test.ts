import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { transitionVideoState } from '../src/db/video-state-store.ts';
import { cannedBrief, cannedScript } from '../src/dev/fixture.ts';
import { toGeneratedScript } from '../src/domain/script.ts';
import { ExitCode } from '../src/process/exit-codes.ts';
import { buttonsOf, createScenario, OPERATOR, type Scenario } from './harness.ts';

const videoRow = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT * FROM videos`).get() as Record<string, unknown> | undefined;
const stateLog = (scenario: Scenario) =>
  scenario
    .openDb()
    .prepare(`SELECT from_state, to_state FROM state_log ORDER BY id`)
    .all()
    .map((row) => {
      const { from_state, to_state } = row as { from_state: string | null; to_state: string };
      return `${from_state ?? '∅'} → ${to_state}`;
    });
const topicStatus = (scenario: Scenario, topicId: number) =>
  scenario.openDb().prepare(`SELECT status FROM topics WHERE id = ?`).pluck().get(topicId);

/** Runs the pipeline until the fixture video waits at Gate 1 and returns that message. */
async function reachGate1(scenario: Scenario) {
  const seeded = scenario.seedFixture();
  const outcome = await scenario.runOnce();
  expect(outcome.exitCode).toBe(ExitCode.OK);
  const gate1 = scenario.telegram.messages.find((message) => message.replyMarkup?.kind === 'inline_keyboard');
  if (!gate1) throw new Error('no Gate 1 message was sent');
  return { ...seeded, gate1 };
}

describe('walking skeleton: admission to Gate 1', () => {
  it('admits the fixture Topic, stores brief, script and claims, and waits at SCRIPT_REVIEW', async () => {
    const scenario = await createScenario();

    const { topicId, snapshotId, gate1 } = await reachGate1(scenario);

    const video = videoRow(scenario)!;
    expect(video.state).toBe('SCRIPT_REVIEW');
    expect(video.topic_id).toBe(topicId);
    expect(JSON.parse(video.brief_json as string)).toMatchObject({ angle_type: 'counter-intuitive' });
    expect(JSON.parse(video.script_json as string)).toMatchObject({ title: 'The useless option that sells the middle plan' });
    expect(video.script_original_json).toBe(video.script_json);
    expect(video.llm_model).toBe('openai/gpt-oss-120b');
    expect(topicStatus(scenario, topicId)).toBe('in_use');
    const db = scenario.openDb();
    expect(db.prepare(`SELECT id, snapshot_id FROM claims ORDER BY id`).all()).toEqual([
      { id: 'c1', snapshot_id: snapshotId },
      { id: 'c2', snapshot_id: snapshotId },
    ]);
    expect(db.prepare(`SELECT snapshot_id FROM video_snapshots`).pluck().all()).toEqual([snapshotId]);
    expect(db.prepare(`SELECT purpose, ok FROM llm_calls ORDER BY id`).all()).toEqual([
      { purpose: 'brief', ok: 1 },
      { purpose: 'script', ok: 1 },
      { purpose: 'verify', ok: 1 },
      { purpose: 'policy', ok: 1 },
    ]);
    expect(stateLog(scenario)).toEqual([
      '∅ → CREATED',
      'CREATED → BRIEF_READY',
      'BRIEF_READY → SCRIPT_DRAFTED',
      'SCRIPT_DRAFTED → SCRIPT_VERIFIED',
      'SCRIPT_VERIFIED → SCRIPT_REVIEW',
    ]);
    // The Gate 1 message went to the operator and its ID was stored.
    expect(gate1.chatId).toBe(OPERATOR.chatId);
    expect(video.tg_message_id).toBe(scenario.telegram.sentMessageIdOf(gate1));
    expect(gate1.text).toContain('Nobody buys the third plan, and that is the point.');
    expect(gate1.text).toContain('shoppers compared the middle plan against it');
    expect(gate1.text).toContain('https://example.invalid/fixture/decoy-pricing');
  });

  it('puts only <action>:<nonce> in the buttons, keyed by the stored Callback Nonce', async () => {
    const scenario = await createScenario();

    const { gate1 } = await reachGate1(scenario);

    const nonce = videoRow(scenario)!.callback_nonce as string;
    expect(nonce).toMatch(/^[0-9a-hjkmnp-tv-z]{12}$/);
    for (const button of buttonsOf(gate1).all) {
      expect(button.callbackData).toMatch(new RegExp(`^[a-z0-9]{2,4}:${nonce}$`));
      expect(Buffer.byteLength(button.callbackData)).toBeLessThanOrEqual(64);
    }
    expect(buttonsOf(gate1).all.map((button) => button.text)).toEqual(['Duyệt kịch bản', 'Sửa', 'Loại']);
  });

  it('admits nothing new while a video is still in the scripting phase', async () => {
    const scenario = await createScenario();
    await reachGate1(scenario);
    const sentBefore = scenario.telegram.messages.length;

    await scenario.runOnce();

    expect(scenario.openDb().prepare(`SELECT COUNT(*) FROM videos`).pluck().get()).toBe(1);
    // Only the run report: no second Gate 1 message.
    expect(scenario.telegram.messages.slice(sentBefore).filter((m) => m.replyMarkup)).toEqual([]);
  });

  it('resends Gate 1 on the next run when the message ID was never saved', async () => {
    const scenario = await createScenario();
    scenario.seedFixture();
    scenario.telegram.failSendsMatching(/Cổng 1/);
    await scenario.runOnce();
    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW', tg_message_id: null });
    const firstNonce = videoRow(scenario)!.callback_nonce;

    scenario.telegram.failSendsMatching(null);
    await scenario.runOnce();

    const video = videoRow(scenario)!;
    expect(video.tg_message_id).not.toBeNull();
    expect(video.callback_nonce).not.toBe(firstNonce);
  });

  it('reports the video, its state and step timings', async () => {
    const scenario = await createScenario();

    await reachGate1(scenario);

    const report = scenario.telegram.messages.at(-1)!.text;
    const videoId = videoRow(scenario)!.id as string;
    expect(report).toContain(videoId);
    expect(report).toContain('SCRIPT_REVIEW');
    expect(report).toMatch(/brief \d+\.\ds/);
    expect(report).toMatch(/script \d+\.\ds/);
  });

  it('marks the video FAILED_LLM and releases the Topic when the script is malformed', async () => {
    const scenario = await createScenario();
    const { topicId } = scenario.seedFixture();
    scenario.llm.reset();
    scenario.llm.respond('brief', { output: { thesis: 'only a thesis' } });

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.OK);
    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_LLM' });
    expect(scenario.openDb().prepare(`SELECT status, fail_count FROM topics WHERE id = ?`).get(topicId)).toEqual({
      status: 'ready',
      fail_count: 1,
    });
    expect(scenario.telegram.messages.at(-1)!.text).toContain('FAILED_LLM');
  });

  it('retries the Video ID when a generated ID collides with an existing one', async () => {
    const scenario = await createScenario();
    scenario.seedFixture();
    const writer = scenario.openWritableDb();
    writer
      .prepare(
        `INSERT INTO videos (id, state, state_updated_at, block_no, target_seconds, created_at)
         VALUES ('000000000000', 'PUBLISHED', '2026-11-01T00:00:00.000Z', 0, 25, '2026-11-01T00:00:00.000Z')`,
      )
      .run();
    // The first ID drawn is all zeros (taken); the next draw comes from the seeded stream.
    scenario.random.enqueue(new Array(12).fill(0));

    await scenario.runOnce();

    const ids = scenario.openDb().prepare(`SELECT id FROM videos ORDER BY created_at`).pluck().all();
    expect(ids).toHaveLength(2);
    expect(ids[1]).toMatch(/^[0-9a-hjkmnp-tv-z]{12}$/);
    expect(ids[1]).not.toBe('000000000000');
  });
});

describe('walking skeleton: Gate 1 buttons', () => {
  it('approves the script by CAS and removes the buttons', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);

    await scenario.press(buttonsOf(gate1).named(/Duyệt/));

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_APPROVED', callback_nonce: null });
    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toMatch(/Đã duyệt/);
    expect(scenario.telegram.markupEdits.at(-1)).toMatchObject({
      chatId: OPERATOR.chatId,
      messageId: scenario.telegram.sentMessageIdOf(gate1),
    });
    expect(scenario.telegram.markupEdits.at(-1)?.replyMarkup).toBeUndefined();
  });

  it('changes state once when Approve is pressed twice', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const approve = buttonsOf(gate1).named(/Duyệt/);

    await scenario.press(approve);
    await scenario.press(approve);

    expect(stateLog(scenario).filter((edge) => edge.endsWith('SCRIPT_APPROVED'))).toEqual([
      'SCRIPT_REVIEW → SCRIPT_APPROVED',
    ]);
    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toBe('Nút đã hết hạn');
  });

  it('answers "Nút đã hết hạn" for an unknown nonce or a button that does not fit the state', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const nonce = videoRow(scenario)!.callback_nonce as string;

    await scenario.press({ text: 'forged', callbackData: 's1a:zzzzzzzzzzzz' });
    await scenario.press({ text: 'wrong gate', callbackData: `v2p:${nonce}` });
    await scenario.press({ text: 'garbage', callbackData: 'not-callback-data' });

    expect(scenario.telegram.callbackAnswers.map((answer) => answer.text)).toEqual([
      'Nút đã hết hạn',
      'Nút đã hết hạn',
      'Nút đã hết hạn',
    ]);
    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(scenario.telegram.markupEdits).toEqual([]);
  });

  it('ignores presses from another chat or another user entirely', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const approve = buttonsOf(gate1).named(/Duyệt/);

    await scenario.press(approve, { chatId: '999' });
    await scenario.press(approve, { userId: '999' });

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(scenario.telegram.callbackAnswers).toEqual([]);
  });

  it('rejects the script by CAS', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);

    await scenario.press(buttonsOf(gate1).named(/Loại/));

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REJECTED', callback_nonce: null });
    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toMatch(/Đã loại/);
  });
});

/** Approves the fixture at Gate 1 and runs the pipeline until it waits at Gate 2. */
async function reachGate2(scenario: Scenario) {
  const reached = await reachGate1(scenario);
  await scenario.press(buttonsOf(reached.gate1).named(/Duyệt/));
  const outcome = await scenario.runOnce();
  expect(outcome.exitCode).toBe(ExitCode.OK);
  const gate2 = scenario.telegram.videos.at(-1);
  if (!gate2) throw new Error('no Gate 2 video was sent');
  return { ...reached, gate2 };
}

describe('walking skeleton: approved script to Gate 2', () => {
  it('synthesizes, renders and encodes into pending/{video_id}/, then waits at VIDEO_REVIEW', async () => {
    const scenario = await createScenario();

    const { gate2 } = await reachGate2(scenario);

    const video = videoRow(scenario)!;
    const id = video.id as string;
    expect(video).toMatchObject({ state: 'VIDEO_REVIEW', tts_provider: 'fake-tts', tts_attempts: 1, render_attempts: 1 });
    expect(video.duration_ms).toBe(35_000);
    expect(video.file_bytes).toBe(scenario.encoder.encodedBytes);
    expect(stateLog(scenario).slice(-6)).toEqual([
      'SCRIPT_REVIEW → SCRIPT_APPROVED',
      'SCRIPT_APPROVED → TTS_RUNNING',
      'TTS_RUNNING → TTS_DONE',
      'TTS_DONE → RENDERING',
      'RENDERING → RENDERED',
      'RENDERED → VIDEO_REVIEW',
    ]);
    // Narration is the hook followed by each scene, never the hook twice.
    expect(scenario.tts.requests[0]!.segments.slice(0, 2)).toEqual([
      'Nobody buys the third plan, and that is the point.',
      'In the fixture study, sixteen of a hundred shoppers picked the small plan.',
    ]);
    const pending = join(scenario.dataDir, 'pending', id);
    expect(scenario.renderer.requests[0]).toMatchObject({ videoId: id });
    expect(scenario.encoder.encodes[0]).toMatchObject({ outputPath: join(pending, 'final.mp4'), maxrateKbps: 4500 });
    expect(gate2).toMatchObject({ chatId: OPERATOR.chatId, filePath: join(pending, 'final.mp4') });
    expect(gate2.caption).toContain('containsSyntheticMedia: true');
    expect(video.tg_message_id).toBe(scenario.telegram.sentMessageIdOf(gate2));
    expect(buttonsOf(gate2).all.map((b) => b.text)).toEqual(['Duyệt và đăng công khai']);
    expect(buttonsOf(gate2).all[0]!.callbackData).toBe(`v2p:${video.callback_nonce as string}`);
  });

  it('reports the render run with its video, state and step timings', async () => {
    const scenario = await createScenario();

    await reachGate2(scenario);

    const report = scenario.telegram.messages.at(-1)!.text;
    expect(report).toContain('VIDEO_REVIEW');
    expect(report).toMatch(/tts \d+\.\ds · render \d+\.\ds · mix \d+\.\ds · encode \d+\.\ds · gate2 \d+\.\ds/);
  });

  it('resends Gate 2 on the next run, without rendering again, when the video was not delivered', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    await scenario.press(buttonsOf(gate1).named(/Duyệt/));
    scenario.telegram.failSendsMatching(/Cổng 2/);
    await scenario.runOnce();
    expect(videoRow(scenario)).toMatchObject({ state: 'VIDEO_REVIEW', tg_message_id: null });
    const firstNonce = videoRow(scenario)!.callback_nonce;

    scenario.telegram.failSendsMatching(null);
    await scenario.runOnce();

    const video = videoRow(scenario)!;
    const [gate2] = scenario.telegram.videos;
    expect(gate2).toBeDefined();
    expect(video.tg_message_id).toBe(scenario.telegram.sentMessageIdOf(gate2!));
    expect(video.callback_nonce).not.toBe(firstNonce);
    expect(buttonsOf(gate2).all[0]!.callbackData).toBe(`v2p:${video.callback_nonce as string}`);
    expect(scenario.renderer.requests).toHaveLength(1);
  });

  it('parks the video in FAILED_TTS when synthesis fails', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    await scenario.press(buttonsOf(gate1).named(/Duyệt/));
    scenario.tts.failNext(new Error('azure is down'));

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_TTS' });
    expect(scenario.telegram.messages.at(-1)!.text).toContain('FAILED_TTS');
  });

  it('parks the video in FAILED_RENDER when rendering fails on both attempts', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    await scenario.press(buttonsOf(gate1).named(/Duyệt/));
    scenario.renderer.failNext(new Error('browser crashed'), new Error('browser crashed'));

    await scenario.runOnce();
    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_RENDER' });
  });
});

describe('walking skeleton: Gate 2 Approve and publish', () => {
  it('uploads through the YouTube port, records the YouTube ID, marks the Topic used and sends a link', async () => {
    const scenario = await createScenario();
    const { topicId, gate2 } = await reachGate2(scenario);
    const id = videoRow(scenario)!.id as string;

    await scenario.press(buttonsOf(gate2).named(/đăng công khai/));

    const video = videoRow(scenario)!;
    const [upload] = scenario.youtube.uploads;
    expect(video).toMatchObject({ state: 'PUBLISHED', youtube_video_id: upload!.youtubeVideoId, upload_attempts: 1 });
    expect(video.upload_session_uri).toMatch(/upload_id=/);
    expect(video.published_at).toBe(scenario.clock.now().toISOString());
    expect(stateLog(scenario).slice(-3)).toEqual([
      'VIDEO_REVIEW → APPROVED',
      'APPROVED → UPLOADING',
      'UPLOADING → PUBLISHED',
    ]);
    expect(topicStatus(scenario, topicId)).toBe('used');
    expect(scenario.telegram.messages.at(-1)!.text).toContain(`https://youtu.be/${upload!.youtubeVideoId}`);
    // Metadata is explicit, and the description ends with the reconciliation line.
    const [session] = [...scenario.youtube.sessions.values()];
    expect(session!.metadata).toMatchObject({
      title: 'The useless option that sells the middle plan',
      privacyStatus: 'public',
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: true,
    });
    expect(session!.metadata.description).toMatch(/https:\/\/example\.invalid\/fixture\/decoy-pricing/);
    expect(session!.metadata.description.endsWith(`\nref:${id}`)).toBe(true);
  });

  it('uploads once when Approve and publish is pressed twice', async () => {
    const scenario = await createScenario();
    const { gate2 } = await reachGate2(scenario);
    const publish = buttonsOf(gate2).named(/đăng công khai/);

    await scenario.press(publish);
    await scenario.press(publish);

    expect(scenario.youtube.uploads).toHaveLength(1);
    expect(scenario.youtube.calls.filter((call) => call === 'videos.insert:create')).toHaveLength(1);
    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toBe('Nút đã hết hạn');
  });

  it('parks the video in FAILED_UPLOAD and tells the operator when the upload fails', async () => {
    const scenario = await createScenario();
    const { gate2 } = await reachGate2(scenario);
    scenario.youtube.scriptUpload(new Error('connection reset'));

    await scenario.press(buttonsOf(gate2).named(/đăng công khai/));

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_UPLOAD' });
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/FAILED_UPLOAD/);
  });
});

describe('walking skeleton: robustness', () => {
  it('deletes pending/{video_id}/ once the video is PUBLISHED', async () => {
    const scenario = await createScenario();
    const { gate2 } = await reachGate2(scenario);
    const pending = join(scenario.dataDir, 'pending', videoRow(scenario)!.id as string);
    expect(existsSync(pending)).toBe(true);

    await scenario.press(buttonsOf(gate2).named(/đăng công khai/));

    expect(videoRow(scenario)).toMatchObject({ state: 'PUBLISHED' });
    expect(existsSync(pending)).toBe(false);
  });

  it('records the YouTube ID as soon as the upload completes, even when the read-back fails', async () => {
    const scenario = await createScenario();
    const { gate2 } = await reachGate2(scenario);
    scenario.youtube.hideUploadsFromReadBack = true;

    await scenario.press(buttonsOf(gate2).named(/đăng công khai/));

    // A later Retry must know the video already exists on YouTube (ADR-0005).
    expect(videoRow(scenario)).toMatchObject({
      state: 'FAILED_UPLOAD',
      youtube_video_id: scenario.youtube.uploads[0]!.youtubeVideoId,
    });
  });

  it('keeps a successful run successful when only the run report cannot be sent', async () => {
    const scenario = await createScenario();
    scenario.seedFixture();
    scenario.telegram.failSendsMatching(/^<b>run-once<\/b>/);

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.OK);
    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(scenario.logLines.join('\n')).toMatch(/run report was not sent/);
  });

  it('shortens an oversized Gate 1 message without breaking its HTML', async () => {
    const scenario = await createScenario();
    const { snapshotId } = scenario.seedFixture();
    const script = cannedScript(snapshotId, 25);
    const longQuote = 'shoppers compared the middle plan against it';
    // The scene count and words are bounded by the Duration Bucket, so the length comes from claims.
    for (let i = 3; i <= 80; i++) {
      script.claims.push({ ...script.claims[1]!, id: `c${i}`, text: `Claim number ${i} <with> & markup`, source_quote: longQuote });
    }
    script.scenes.forEach((scene, i) => (scene.headline = `Scene ${'ABCD'[i]} <b>old</b> & co`));
    scenario.llm.reset();
    scenario.llm.respond('brief', { output: cannedBrief() });
    scenario.llm.respond('script', { output: toGeneratedScript(script) });

    await scenario.runOnce();

    const gate1 = scenario.telegram.messages.find((message) => message.replyMarkup)!;
    expect(gate1.text.length).toBeLessThanOrEqual(4096);
    expect(gate1.text).toMatch(/…/);
    // The header and the closing line survive; only middle lines are dropped.
    expect(gate1.text.startsWith('<b>Cổng 1 · Duyệt kịch bản</b>')).toBe(true);
    expect(gate1.text).toMatch(/Generator: openai\/gpt-oss-120b · Verifier: gemini-3.5-flash-lite · 25s$/);
    for (const tag of ['b', 'code']) {
      expect(gate1.text.split(`<${tag}>`).length).toBe(gate1.text.split(`</${tag}>`).length);
    }
    expect(videoRow(scenario)!.tg_message_id).not.toBeNull();
  });
});

describe('walking skeleton: approver restarts and failures', () => {
  /** Simulates a crash after the Gate 2 decision was recorded, by moving the video by CAS. */
  function leaveVideoIn(scenario: Scenario, states: ('APPROVED' | 'UPLOADING')[]) {
    const db = scenario.openWritableDb();
    const id = videoRow(scenario)!.id as string;
    let from = 'VIDEO_REVIEW' as const as 'VIDEO_REVIEW' | 'APPROVED' | 'UPLOADING';
    db.prepare(`UPDATE videos SET privacy_requested = 'public', callback_nonce = NULL WHERE id = ?`).run(id);
    for (const to of states) {
      expect(transitionVideoState(db, scenario.clock, { videoId: id, from, to })).toBe(true);
      from = to;
    }
  }

  it('uploads a video left APPROVED when the approver starts again', async () => {
    const scenario = await createScenario();
    await reachGate2(scenario);
    leaveVideoIn(scenario, ['APPROVED']);

    await (await scenario.restartApprover()).settled();

    expect(videoRow(scenario)).toMatchObject({ state: 'PUBLISHED' });
    expect(scenario.youtube.uploads).toHaveLength(1);
  });

  it('parks a video left UPLOADING in FAILED_UPLOAD on start, without opening a new upload', async () => {
    const scenario = await createScenario();
    await reachGate2(scenario);
    leaveVideoIn(scenario, ['APPROVED', 'UPLOADING']);

    await (await scenario.restartApprover()).settled();

    // The old session may have finished; only a session check or reconciliation can tell (ADR-0005).
    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_UPLOAD' });
    expect(scenario.youtube.calls).toEqual([]);
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/FAILED_UPLOAD/);
  });

  it('keeps polling while an upload runs: the publish press returns before the upload ends', async () => {
    const scenario = await createScenario();
    const { gate2 } = await reachGate2(scenario);
    const release = scenario.youtube.holdUploads();

    await scenario.handleUpdate({
      updateId: 900,
      kind: 'callback_query',
      callbackQueryId: 'cq900',
      from: { id: OPERATOR.userId },
      chat: { id: OPERATOR.chatId },
      messageId: 1,
      data: buttonsOf(gate2).named(/đăng công khai/).callbackData,
    });
    expect(videoRow(scenario)).toMatchObject({ state: 'UPLOADING' });

    release();
    await (await scenario.startApprover()).settled();
    expect(videoRow(scenario)).toMatchObject({ state: 'PUBLISHED' });
  });

  it('answers the press with an error instead of dropping it when recording the decision fails', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    scenario
      .openWritableDb()
      .exec(`CREATE TRIGGER broken BEFORE UPDATE ON videos BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;`);

    await scenario.press(buttonsOf(gate1).named(/Duyệt/));

    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toMatch(/lỗi.*bấm lại/i);
    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REVIEW' });
  });

  it('rejects a script whose title, description or tags contain < or >, which YouTube refuses', async () => {
    const scenario = await createScenario();
    const { snapshotId } = scenario.seedFixture();
    scenario.llm.reset();
    scenario.llm.respond('brief', { output: cannedBrief() });
    scenario.llm.respond('script', { output: toGeneratedScript({ ...cannedScript(snapshotId, 25), description: 'price < value' }) });

    await scenario.runOnce();

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_LLM' });
  });

  it('keeps Gate 1 within 4096 characters even when the brief itself is huge', async () => {
    const scenario = await createScenario();
    const { snapshotId } = scenario.seedFixture();
    scenario.llm.reset();
    scenario.llm.respond('brief', { output: { ...cannedBrief(), mechanism: 'm'.repeat(3000), counterexample: 'c'.repeat(3000) } });
    scenario.llm.respond('script', { output: toGeneratedScript(cannedScript(snapshotId, 25)) });

    await scenario.runOnce();

    const gate1 = scenario.telegram.messages.find((message) => message.replyMarkup)!;
    expect(gate1.text.length).toBeLessThanOrEqual(4096);
    expect(gate1.text).toMatch(/Generator: openai\/gpt-oss-120b · Verifier: gemini-3.5-flash-lite · 25s$/);
  });

  it('keeps the Gate 2 caption within 1024 characters even with very long tags', async () => {
    const scenario = await createScenario();
    const { snapshotId } = scenario.seedFixture();
    scenario.llm.reset();
    scenario.llm.respond('brief', { output: cannedBrief() });
    scenario.llm.respond('script', { output: toGeneratedScript({ ...cannedScript(snapshotId, 25), tags: new Array(8).fill('t'.repeat(200)) }) });
    await scenario.runOnce();
    await scenario.press(buttonsOf(scenario.telegram.messages.find((m) => m.replyMarkup)).named(/Duyệt/));

    await scenario.runOnce();

    const caption = scenario.telegram.videos.at(-1)!.caption!;
    expect(caption.length).toBeLessThanOrEqual(1024);
    expect(caption).toContain('containsSyntheticMedia: true');
  });

  it('does not try to resend Gate 2 when the rendered file is gone, and says so', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    await scenario.press(buttonsOf(gate1).named(/Duyệt/));
    scenario.telegram.failSendsMatching(/Cổng 2/);
    await scenario.runOnce();
    scenario.telegram.failSendsMatching(null);
    rmSync(join(scenario.dataDir, 'pending', videoRow(scenario)!.id as string, 'final.mp4'));
    const attemptsBefore = scenario.telegram.videos.length;

    await scenario.runOnce();

    expect(scenario.telegram.videos).toHaveLength(attemptsBefore);
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/final\.mp4/);
  });
});

describe('walking skeleton: the whole path', () => {
  it('takes the fixture Topic from admission to PUBLISHED with two runs and two presses', async () => {
    const scenario = await createScenario();
    const { topicId } = scenario.seedFixture();

    await scenario.runOnce();
    const gate1 = scenario.telegram.messages.find((message) => message.replyMarkup)!;
    await scenario.press(buttonsOf(gate1).named(/Duyệt/));
    await scenario.runOnce();
    await scenario.press(buttonsOf(scenario.telegram.videos.at(-1)).named(/đăng công khai/));

    expect(videoRow(scenario)).toMatchObject({ state: 'PUBLISHED' });
    expect(topicStatus(scenario, topicId)).toBe('used');
    expect(stateLog(scenario)).toEqual([
      '∅ → CREATED',
      'CREATED → BRIEF_READY',
      'BRIEF_READY → SCRIPT_DRAFTED',
      'SCRIPT_DRAFTED → SCRIPT_VERIFIED',
      'SCRIPT_VERIFIED → SCRIPT_REVIEW',
      'SCRIPT_REVIEW → SCRIPT_APPROVED',
      'SCRIPT_APPROVED → TTS_RUNNING',
      'TTS_RUNNING → TTS_DONE',
      'TTS_DONE → RENDERING',
      'RENDERING → RENDERED',
      'RENDERED → VIDEO_REVIEW',
      'VIDEO_REVIEW → APPROVED',
      'APPROVED → UPLOADING',
      'UPLOADING → PUBLISHED',
    ]);
  });
});
