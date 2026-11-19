import { describe, expect, it, vi } from 'vitest';
import { transitionVideoState } from '../src/db/video-state-store.ts';
import { cannedBrief, cannedScript } from '../src/dev/fixture.ts';
import { toGeneratedScript, type Script } from '../src/domain/script.ts';
import { ExitCode } from '../src/process/exit-codes.ts';
import { buttonsOf, createScenario, OPERATOR, type Scenario } from './harness.ts';

const TEST_CHANNEL = 'UCtestChannel00000000001';
const PRODUCTION_CHANNEL = 'UCproductionChannel000001';

const videoRow = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT * FROM videos`).get() as Record<string, unknown>;

/** Runs the fixture Topic to Gate 2 and returns the "Approve and publish" button. */
async function reachGate2(scenario: Scenario, script?: (script: Record<string, unknown>) => void) {
  const { snapshotId } = scenario.seedFixture();
  if (script) {
    const custom = cannedScript(snapshotId, 25) as unknown as Record<string, unknown>;
    script(custom);
    scenario.llm.reset();
    scenario.llm.respond('brief', { output: cannedBrief() });
    scenario.llm.respond('script', { output: toGeneratedScript(custom as unknown as Script) });
  }
  expect((await scenario.runOnce()).exitCode).toBe(ExitCode.OK);
  const gate1 = scenario.telegram.messages.find((message) => message.replyMarkup?.kind === 'inline_keyboard');
  await scenario.press(buttonsOf(gate1).named(/Duyệt/));
  expect((await scenario.runOnce()).exitCode).toBe(ExitCode.OK);
  return { snapshotId, publish: buttonsOf(scenario.telegram.videos.at(-1)).named(/đăng công khai/) };
}

describe('upload: channel guard (ADR-0013)', () => {
  it('resolves the channel of the loaded token before opening an Upload Session on the Test Channel', async () => {
    const scenario = await createScenario();
    const { publish } = await reachGate2(scenario);

    await scenario.press(publish);

    expect(videoRow(scenario)).toMatchObject({ state: 'PUBLISHED' });
    expect(scenario.youtube.calls.slice(0, 2)).toEqual(['channels.list', 'videos.insert:create']);
  });

  it('stops before any videos.insert and alerts the operator when the token belongs to another channel', async () => {
    const scenario = await createScenario();
    const { publish } = await reachGate2(scenario);
    scenario.youtube.channelId = PRODUCTION_CHANNEL;

    await scenario.press(publish);

    expect(scenario.youtube.calls).toEqual(['channels.list']);
    expect(scenario.youtube.sessions.size).toBe(0);
    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_UPLOAD', upload_session_uri: null, youtube_video_id: null });
    const alert = scenario.telegram.messages.at(-1)!.text;
    expect(alert).toContain(PRODUCTION_CHANNEL);
    expect(alert).toContain(TEST_CHANNEL);
  });
});

describe('upload: Upload Session URI (ADR-0005)', () => {
  it('persists the Upload Session URI before the first byte is sent', async () => {
    const scenario = await createScenario();
    const { publish } = await reachGate2(scenario);
    const release = scenario.youtube.holdUploads();

    await scenario.handleUpdate({
      updateId: 900,
      kind: 'callback_query',
      callbackQueryId: 'cq900',
      from: { id: OPERATOR.userId },
      chat: { id: OPERATOR.chatId },
      messageId: 1,
      data: publish.callbackData,
    });

    // The upload is now sending bytes and held there.
    await vi.waitFor(() => expect(scenario.youtube.calls).toContain('videos.insert:upload@0'));
    const [sessionUri] = [...scenario.youtube.sessions.keys()];
    expect(sessionUri).toBeDefined();
    expect(videoRow(scenario)).toMatchObject({ state: 'UPLOADING', upload_session_uri: sessionUri });
    release();
    await (await scenario.startApprover()).settled();
  });

  it('keeps the Upload Session URI out of the log, Telegram and the stored error', async () => {
    const scenario = await createScenario();
    const { publish } = await reachGate2(scenario);
    scenario.youtube.scriptUpload(
      new Error('PUT https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=fake1 failed'),
    );

    await scenario.press(publish);

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_UPLOAD' });
    const everything = [
      ...scenario.logLines,
      ...scenario.telegram.messages.map((message) => message.text),
      String(videoRow(scenario).error),
    ].join('\n');
    expect(everything).toContain('failed');
    expect(everything).not.toContain('upload_id=fake1');
  });
});

describe('upload: explicit metadata', () => {
  /** Leaves the video APPROVED as a scheduled Gate 2 decision would (ticket 14), then restarts. */
  async function approveScheduled(scenario: Scenario, publishAt: string) {
    const db = scenario.openWritableDb();
    const id = videoRow(scenario).id as string;
    db.prepare(`UPDATE videos SET privacy_requested = 'private', publish_at = ?, callback_nonce = NULL WHERE id = ?`).run(
      publishAt,
      id,
    );
    expect(transitionVideoState(db, scenario.clock, { videoId: id, from: 'VIDEO_REVIEW', to: 'APPROVED' })).toBe(true);
    await (await scenario.restartApprover()).settled();
  }

  it('uploads a scheduled video as private with its publishAt, and confirms both on read-back', async () => {
    const scenario = await createScenario();
    await reachGate2(scenario);
    const publishAt = new Date(scenario.clock.now().getTime() + 2 * 86_400_000).toISOString();

    await approveScheduled(scenario, publishAt);

    const [session] = [...scenario.youtube.sessions.values()];
    expect(session!.metadata).toMatchObject({
      privacyStatus: 'private',
      publishAt,
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: true,
    });
    expect(videoRow(scenario)).toMatchObject({ state: 'PUBLISHED', publish_at: publishAt });
    expect(scenario.youtube.calls).toContain('videos.list');
  });

  it('sends no publishAt for a video published now', async () => {
    const scenario = await createScenario();
    const { publish } = await reachGate2(scenario);

    await scenario.press(publish);

    const [session] = [...scenario.youtube.sessions.values()];
    expect(session!.metadata.privacyStatus).toBe('public');
    expect(session!.metadata).not.toHaveProperty('publishAt');
  });

  it('sets containsSyntheticMedia from SYNTHETIC_MEDIA_FLAG', async () => {
    const scenario = await createScenario();
    scenario.env.SYNTHETIC_MEDIA_FLAG = 'false';
    const { publish } = await reachGate2(scenario);

    await scenario.press(publish);

    const [session] = [...scenario.youtube.sessions.values()];
    expect(session!.metadata.containsSyntheticMedia).toBe(false);
  });

  it('does not mark the video PUBLISHED when YouTube holds another publishAt than the one sent', async () => {
    const scenario = await createScenario();
    await reachGate2(scenario);
    scenario.youtube.alterReadBack = (video) => ({ ...video, publishAt: '2030-01-01T00:00:00.000Z' });
    const publishAt = new Date(scenario.clock.now().getTime() + 2 * 86_400_000).toISOString();

    await approveScheduled(scenario, publishAt);

    expect(videoRow(scenario)).toMatchObject({
      state: 'FAILED_UPLOAD',
      youtube_video_id: scenario.youtube.uploads[0]!.youtubeVideoId,
    });
  });

  it('does not mark the video PUBLISHED when YouTube holds another privacyStatus than the one sent', async () => {
    const scenario = await createScenario();
    const { publish } = await reachGate2(scenario);
    scenario.youtube.alterReadBack = (video) => ({ ...video, privacyStatus: 'private' });

    await scenario.press(publish);

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_UPLOAD' });
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/privacyStatus/);
  });

  it('does not mark the video PUBLISHED when YouTube does not hold the synthetic-media disclosure sent (ADR-0006)', async () => {
    const scenario = await createScenario();
    const { publish } = await reachGate2(scenario);
    scenario.youtube.alterReadBack = (video) => ({ ...video, containsSyntheticMedia: false });

    await scenario.press(publish);

    expect(videoRow(scenario)).toMatchObject({
      state: 'FAILED_UPLOAD',
      youtube_video_id: scenario.youtube.uploads[0]!.youtubeVideoId,
    });
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/containsSyntheticMedia/);
  });

  it('does not mark the video PUBLISHED when the read-back omits the synthetic-media disclosure', async () => {
    const scenario = await createScenario();
    const { publish } = await reachGate2(scenario);
    scenario.youtube.alterReadBack = ({ containsSyntheticMedia: _omitted, ...video }) => video;

    await scenario.press(publish);

    expect(videoRow(scenario)).toMatchObject({ state: 'FAILED_UPLOAD' });
    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/containsSyntheticMedia/);
  });
});

describe('upload: description (story 87)', () => {
  it('fits 5000 bytes with sources, the Wikipedia attribution and an untruncated final ref line', async () => {
    const scenario = await createScenario();
    const { publish } = await reachGate2(scenario, (script) => {
      script.description = 'Ünïcödé body sentence that goes on. '.repeat(400);
    });
    const db = scenario.openWritableDb();
    db.prepare(`UPDATE source_snapshots SET url = 'https://en.wikipedia.org/wiki/Decoy_effect'`).run();
    const id = videoRow(scenario).id as string;

    await scenario.press(publish);

    const [session] = [...scenario.youtube.sessions.values()];
    const description = session!.metadata.description;
    expect(Buffer.byteLength(description)).toBeLessThanOrEqual(5000);
    expect(description).toContain('Ünïcödé body sentence');
    expect(description).toContain('https://en.wikipedia.org/wiki/Decoy_effect');
    expect(description).toContain('CC BY-SA');
    expect(description.split('\n').at(-1)).toBe(`ref:${id}`);
    expect(videoRow(scenario)).toMatchObject({ state: 'PUBLISHED' });
  });
});
