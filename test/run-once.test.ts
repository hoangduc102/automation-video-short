import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { ExitCode } from '../src/process/exit-codes.ts';
import { createScenario, TEST_SECRETS } from './harness.ts';

describe('pipeline.runOnce on an empty database', () => {
  it('sends one run report to the operator chat and exits cleanly', async () => {
    const scenario = await createScenario();

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(0);
    expect(scenario.telegram.messages).toHaveLength(1);
    const [report] = scenario.telegram.messages;
    expect(report?.chatId).toBe('111222333');
    expect(report?.text).toContain('run-once');
  });
});

describe('configuration validation', () => {
  it('fails fast naming every missing required key, without contacting Telegram', async () => {
    const scenario = await createScenario();
    delete scenario.env.GROQ_API_KEY;
    scenario.env.AZURE_SPEECH_KEY = '';

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    const log = scenario.logLines.join('\n');
    expect(log).toContain('GROQ_API_KEY is required');
    expect(log).toContain('AZURE_SPEECH_KEY is required');
    expect(scenario.telegram.messages).toHaveLength(0);
  });

  it.each([
    ['FFmpeg', 'ffmpeg', /FFmpeg not found.*FFMPEG_PATH/],
    ['FFprobe', 'ffprobe', /FFprobe not found.*FFPROBE_PATH/],
  ])('fails fast when %s cannot be run', async (_label, command, message) => {
    const scenario = await createScenario();
    scenario.systemProbe.missingExecutables.add(command);

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    expect(scenario.logLines.join('\n')).toMatch(message);
  });

  it('uses FFMPEG_PATH and FFPROBE_PATH when they are set', async () => {
    const scenario = await createScenario();
    scenario.env.FFMPEG_PATH = 'C:/tools/ffmpeg.exe';
    scenario.env.FFPROBE_PATH = 'C:/tools/ffprobe.exe';
    scenario.systemProbe.missingExecutables.add('C:/tools/ffprobe.exe');

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    const log = scenario.logLines.join('\n');
    expect(log).toMatch(/FFprobe not found.*C:\/tools\/ffprobe\.exe/);
    expect(log).not.toMatch(/FFmpeg not found/);
  });

  it('fails fast when no browser is found', async () => {
    const scenario = await createScenario();
    scenario.systemProbe.browserFound = false;

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    expect(scenario.logLines.join('\n')).toMatch(/Browser not found.*CHROMIUM_EXECUTABLE_PATH/);
  });

  it('fails fast when REMOTION_BUNDLE_DIR holds no Remotion bundle', async () => {
    const scenario = await createScenario();
    const empty = join(scenario.dataDir, 'no-bundle-here');
    mkdirSync(empty);
    scenario.env.REMOTION_BUNDLE_DIR = empty;

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    expect(scenario.logLines.join('\n')).toMatch(/Remotion bundle not found.*REMOTION_BUNDLE_DIR/);
  });

  it.each([
    ['YT_EXPECTED_CHANNEL_ID is missing', { YT_EXPECTED_CHANNEL_ID: '' }, /YT_EXPECTED_CHANNEL_ID is required/],
    [
      'YT_TEST_EXPECTED_CHANNEL_ID is missing',
      { YT_TEST_EXPECTED_CHANNEL_ID: undefined },
      /YT_TEST_EXPECTED_CHANNEL_ID is required/,
    ],
    [
      'both channel IDs are equal',
      { YT_EXPECTED_CHANNEL_ID: 'UCsame000000000000000001', YT_TEST_EXPECTED_CHANNEL_ID: 'UCsame000000000000000001' },
      /YT_EXPECTED_CHANNEL_ID and YT_TEST_EXPECTED_CHANNEL_ID must differ/,
    ],
  ])('fails fast when %s', async (_label, overrides, message) => {
    const scenario = await createScenario();
    Object.assign(scenario.env, overrides);

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    expect(scenario.logLines.join('\n')).toMatch(message);
  });

  it.each([
    ['RUN_LOCK_PORT', 'not-a-port'],
    ['MAX_IN_FLIGHT', '0'],
    ['TELEGRAM_CHAT_ID', 'me'],
    ['TELEGRAM_ALLOWED_USER_IDS', '123,abc'],
    ['DURATION_BUCKETS', '25,thirty'],
    ['PUBLISH_TIMEZONE', 'America/Nowhere'],
    ['PUBLISH_SLOTS', '19:00,25:00'],
    ['TTS_RATE', 'fast'],
    ['SYNTHETIC_MEDIA_FLAG', 'yes'],
  ])('rejects a malformed %s', async (key, value) => {
    const scenario = await createScenario();
    scenario.env[key] = value;

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.CONFIG_INVALID);
    expect(scenario.logLines.join('\n')).toContain(key);
  });

  it('never echoes a secret value in the error', async () => {
    const scenario = await createScenario();
    scenario.env.YT_EXPECTED_CHANNEL_ID = '';

    await scenario.runOnce();

    const log = scenario.logLines.join('\n');
    for (const secret of Object.values(TEST_SECRETS)) expect(log).not.toContain(secret);
  });
});

describe('secret redaction', () => {
  const UPLOAD_SESSION_URI =
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=ADPycdvz9Xk3hQ_sessionSecret';
  const LEAKY_ERROR = new Error(
    [
      `request to https://api.telegram.org/bot${TEST_SECRETS.TELEGRAM_BOT_TOKEN}/sendMessage failed`,
      `groq key ${TEST_SECRETS.GROQ_API_KEY}`,
      `azure key ${TEST_SECRETS.AZURE_SPEECH_KEY}`,
      `resuming ${UPLOAD_SESSION_URI}`,
      'Authorization: Bearer ya29.a0AfB_byC-accessTokenNotInEnv',
      '{"refresh_token": "1//0gRefreshTokenNotInEnvironment_abcdef"}',
      'token refresh body: client_id=123.apps&client_secret=GOCSPX-clientSecretNotInEnv_0123&grant_type=refresh_token',
    ].join('\n'),
  );
  const LEAKED = [
    ...Object.values(TEST_SECRETS),
    UPLOAD_SESSION_URI,
    'ADPycdvz9Xk3hQ_sessionSecret',
    'ya29.a0AfB_byC-accessTokenNotInEnv',
    '1//0gRefreshTokenNotInEnvironment_abcdef',
    'GOCSPX-clientSecretNotInEnv_0123',
  ];

  it('keeps tokens, keys and Upload Session URIs out of the log when a send fails', async () => {
    const scenario = await createScenario();
    scenario.telegram.failNextSend(LEAKY_ERROR);

    await scenario.runOnce();

    const log = scenario.logLines.join('\n');
    expect(log).toContain('the run report was not sent');
    expect(log).toContain('[REDACTED]');
    for (const secret of LEAKED) expect(log).not.toContain(secret);
  });

  it('tells the operator about a failed step without leaking secrets, in Telegram or the database', async () => {
    const scenario = await createScenario();
    scenario.seedFixture();
    scenario.llm.reset();
    scenario.llm.respond('brief', { error: LEAKY_ERROR });

    await scenario.runOnce();

    const report = scenario.telegram.messages.at(-1)!.text;
    expect(report).toContain('FAILED_LLM');
    expect(report).toContain('api.telegram.org/bot[REDACTED]/sendMessage');
    for (const secret of LEAKED) expect(report).not.toContain(secret);
    const stored = scenario.openDb().prepare(`SELECT v.error || ' ' || l.error FROM videos v, llm_calls l`).pluck().get() as string;
    expect(stored).toContain('[REDACTED]');
    for (const secret of LEAKED) expect(stored).not.toContain(secret);
  });

  it('redacts a secret whose env value carries stray whitespace, as configuration trims it', async () => {
    const scenario = await createScenario();
    // A CRLF .env file or a trailing space: config uses the trimmed key, so errors echo it trimmed.
    scenario.env.AZURE_SPEECH_KEY = `${TEST_SECRETS.AZURE_SPEECH_KEY}\r`;
    scenario.telegram.failNextSend(new Error(`azure rejected key ${TEST_SECRETS.AZURE_SPEECH_KEY}`));

    await scenario.runOnce();

    const everything = [...scenario.logLines, ...scenario.telegram.messages.map((m) => m.text)].join('\n');
    expect(everything).not.toContain(TEST_SECRETS.AZURE_SPEECH_KEY);
  });
});

describe('failure reporting', () => {
  it('logs the network error a Telegram client wraps in `error` (grammY HttpError)', async () => {
    const scenario = await createScenario();
    scenario.telegram.failNextSend(
      Object.assign(new Error("Network request for 'sendMessage' failed!"), {
        name: 'HttpError',
        error: new Error('request to https://api.telegram.org failed, reason: read ECONNRESET'),
      }),
    );

    await scenario.runOnce();

    expect(scenario.logLines.join('\n')).toContain('read ECONNRESET');
  });

  it('logs the cause chain of a failure, not just the outer message', async () => {
    const scenario = await createScenario();
    scenario.telegram.failNextSend(
      new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 149.154.167.220:443') }),
    );

    await scenario.runOnce();

    const log = scenario.logLines.join('\n');
    expect(log).toContain('fetch failed');
    expect(log).toContain('ECONNREFUSED');
  });

  it('alerts the operator when the database cannot be opened', async () => {
    const scenario = await createScenario();
    // A directory where the database file should be: SQLite cannot open it.
    mkdirSync(join(scenario.dataDir, 'system.db'));

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.FAILURE);
    expect(scenario.telegram.messages).toHaveLength(1);
    expect(scenario.telegram.messages[0]!.text).toContain('lỗi');
  });

  it('refuses a database whose schema is newer than this build, and alerts the operator', async () => {
    const scenario = await createScenario();
    const newer = new Database(join(scenario.dataDir, 'system.db'));
    newer.pragma('user_version = 99');
    newer.close();

    const outcome = await scenario.runOnce();

    expect(outcome.exitCode).toBe(ExitCode.FAILURE);
    expect(scenario.logLines.join('\n')).toMatch(/schema version 99 is newer than this build/);
    expect(scenario.telegram.messages).toHaveLength(1);
  });
});

describe('schema migrations', () => {
  const TABLES = [
    'corrections',
    'claims',
    'heartbeat',
    'llm_calls',
    'script_edits',
    'source_snapshots',
    'state_log',
    'topic_sources',
    'topics',
    'usage_counters',
    'video_metric_snapshots',
    'video_snapshots',
    'videos',
  ];

  it('creates every plan §11 table, without yt_cache, in WAL mode', async () => {
    const scenario = await createScenario();

    await scenario.runOnce();

    const db = scenario.openDb();
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .pluck()
      .all();
    expect(tables).toEqual([...TABLES].sort());
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
  });

  it('creates the partial unique indexes on nonce, publish_at and youtube_video_id', async () => {
    const scenario = await createScenario();

    await scenario.runOnce();

    const indexes = scenario
      .openDb()
      .prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'videos' AND sql IS NOT NULL`)
      .all() as { name: string; sql: string }[];
    const sqlOf = (name: string) => indexes.find((index) => index.name === name)?.sql ?? '';
    expect(sqlOf('idx_videos_nonce')).toMatch(/UNIQUE INDEX.*\(callback_nonce\)\s+WHERE callback_nonce IS NOT NULL/s);
    expect(sqlOf('idx_videos_publish_at')).toMatch(/UNIQUE INDEX.*\(publish_at\)\s+WHERE publish_at IS NOT NULL/s);
    expect(sqlOf('idx_videos_youtube_id')).toMatch(
      /UNIQUE INDEX.*\(youtube_video_id\)\s+WHERE youtube_video_id IS NOT NULL/s,
    );
    expect(sqlOf('idx_videos_state')).toMatch(/INDEX.*\(state\)/s);
  });

  it('puts no CHECK constraint on videos.state', async () => {
    const scenario = await createScenario();

    await scenario.runOnce();

    const videosSql = scenario
      .openDb()
      .prepare(`SELECT sql FROM sqlite_master WHERE name = 'videos'`)
      .pluck()
      .get() as string;
    expect(videosSql).toMatch(/\bstate TEXT NOT NULL,/);
    expect(videosSql).not.toMatch(/CHECK\s*\(\s*state\b/);
  });

  it('is idempotent across runs and keeps existing rows', async () => {
    const scenario = await createScenario();
    await scenario.runOnce();
    const writer = new Database(join(scenario.dataDir, 'system.db'));
    writer.prepare(`INSERT INTO heartbeat (name, last_seen) VALUES ('approver', '2026-11-18T00:00:00.000Z')`).run();
    writer.close();

    const second = await scenario.runOnce();

    expect(second.exitCode).toBe(ExitCode.OK);
    const heartbeat = scenario.openDb().prepare(`SELECT last_seen FROM heartbeat WHERE name = 'approver'`).pluck().get();
    expect(heartbeat).toBe('2026-11-18T00:00:00.000Z');
  });
});

describe('Run Lock', () => {
  it('makes a second concurrent run-once exit immediately with the dedicated code', async () => {
    const scenario = await createScenario();
    const releaseFirstRun = scenario.telegram.holdSends();
    const firstRun = scenario.runOnce();
    // The first run is now sending its report, so it is mid-run and holds the lock.
    await waitUntil(() => scenario.telegram.heldSends === 1);

    const secondRun = await scenario.runOnce();

    expect(secondRun.exitCode).toBe(ExitCode.RUN_LOCK_HELD);
    releaseFirstRun();
    expect((await firstRun).exitCode).toBe(ExitCode.OK);
    // Only the first run reported; the second did nothing at all.
    expect(scenario.telegram.messages).toHaveLength(1);
  });

  it('is released when a run ends, so the next run proceeds', async () => {
    const scenario = await createScenario();

    await scenario.runOnce();
    const next = await scenario.runOnce();

    expect(next.exitCode).toBe(ExitCode.OK);
    expect(scenario.telegram.messages).toHaveLength(2);
  });
});

async function waitUntil(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((r) => setTimeout(r, 5));
  if (!condition()) throw new Error('condition never became true');
}
