import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach } from 'vitest';
import { openApprover, type Approver } from '../src/approver/approver.ts';
import { openDatabase } from '../src/db/database.ts';
import { cannedBrief, cannedScript } from '../src/dev/fixture.ts';
import { toGeneratedScript, type Script } from '../src/domain/script.ts';
import { seedFixtureTopic } from '../src/dev/seed.ts';
import { runOnce, type RunOutcome } from '../src/pipeline/run-once.ts';
import type { InlineButton, TelegramUpdate } from '../src/ports/telegram.ts';
import { runTopics, type TopicsCommand, type TopicsOutcome } from '../src/topics/run-topics.ts';
import { FakeClock } from './fakes/fake-clock.ts';
import { FakeLlmClient } from './fakes/fake-llm.ts';
import { FakeEncoder, FakeMediaProbe, FakeRenderer } from './fakes/fake-media.ts';
import { FakeRandomSource } from './fakes/fake-random.ts';
import { FakeSystemProbe } from './fakes/fake-system-probe.ts';
import { FakeTelegramClient } from './fakes/fake-telegram.ts';
import { FakeTtsProvider } from './fakes/fake-tts.ts';
import { FakeWikipediaClient } from './fakes/fake-wikipedia.ts';
import { FakeYouTubeClient } from './fakes/fake-youtube.ts';

export const TEST_SECRETS = {
  GROQ_API_KEY: 'gsk_testGroqKey0123456789abcdefghijklmnop',
  LLM_PROVIDER_2_KEY: 'AIzaTestGeminiKey0123456789abcdefghijk',
  AZURE_SPEECH_KEY: 'azure0123456789abcdef0123456789ab',
  TELEGRAM_BOT_TOKEN: '7123456789:AAFakeBotTokenForTests_0123456789abcd',
  YT_API_KEY: 'AIzaTestYouTubeKey0123456789abcdefghij',
} as const;

export const OPERATOR = { chatId: '111222333', userId: '111222333' } as const;

/** A complete, valid environment; tests override or delete single keys. */
export function validEnv(dataDir: string, runLockPort: number): Record<string, string | undefined> {
  return {
    ...TEST_SECRETS,
    GROQ_MODEL: 'openai/gpt-oss-120b',
    GROQ_FALLBACK_MODEL: 'openai/gpt-oss-20b',
    LLM_PROVIDER_2: 'gemini',
    LLM_PROVIDER_2_MODEL: 'gemini-3.5-flash-lite',
    AZURE_SPEECH_REGION: 'eastus',
    AZURE_VOICE: 'en-US-AndrewNeural',
    TTS_RATE: '+8%',
    TELEGRAM_CHAT_ID: OPERATOR.chatId,
    TELEGRAM_ALLOWED_USER_IDS: OPERATOR.userId,
    YT_EXPECTED_CHANNEL_ID: 'UCproductionChannel000001',
    YT_TEST_EXPECTED_CHANNEL_ID: 'UCtestChannel00000000001',
    SYNTHETIC_MEDIA_FLAG: 'true',
    DATA_DIR: dataDir,
    CHROMIUM_EXECUTABLE_PATH: '',
    FFMPEG_PATH: '',
    FFPROBE_PATH: '',
    RUN_LOCK_PORT: String(runLockPort),
    // One bucket keeps the canned 25-second script valid; Permuted Block tests set all three.
    DURATION_BUCKETS: '25',
  };
}

/** The rows `writeTestAudioAssets` records; tests rewrite `assets/LICENSES.md` from them. */
export const TEST_AUDIO_ROWS = [
  '| audio/music/test-ambient.wav | music | Test ambient | Test author | https://example.invalid/ambient | CC0-1.0 | 2026-11-20 | no | test fixture |',
  '| audio/sfx/test-whoosh.wav | whoosh | Test whoosh | Test author | https://example.invalid/whoosh | CC0-1.0 | 2026-11-20 | no | test fixture |',
] as const;

/** Writes `assets/LICENSES.md` with the audio table header and the given rows. */
export function writeLicenses(assetsDir: string, rows: readonly string[]): void {
  writeFileSync(
    join(assetsDir, 'LICENSES.md'),
    [
      '# Asset licenses',
      '',
      '## Audio',
      '',
      '| file | role | title | author | source_url | license | downloaded_on | ai_generated | evidence |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...rows,
      '',
    ].join('\n'),
  );
}

/** Placeholder audio files (the fake Encoder never decodes them) and their license rows. */
function writeTestAudioAssets(assetsDir: string): void {
  for (const file of ['audio/music/test-ambient.wav', 'audio/sfx/test-whoosh.wav']) {
    mkdirSync(dirname(join(assetsDir, file)), { recursive: true });
    writeFileSync(join(assetsDir, file), 'placeholder audio');
  }
  writeLicenses(assetsDir, TEST_AUDIO_ROWS);
}

/** Finds a loopback port that is free right now, so parallel test files never share a Run Lock. */
export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0 }, () => {
      const address = server.address();
      if (address === null || typeof address === 'string') return reject(new Error('no port'));
      server.close(() => resolve(address.port));
    });
  });
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

export interface Scenario {
  dataDir: string;
  /** The bundled assets directory (`assets/` in the repository), with licensed test audio. */
  assetsDir: string;
  env: Record<string, string | undefined>;
  telegram: FakeTelegramClient;
  clock: FakeClock;
  random: FakeRandomSource;
  systemProbe: FakeSystemProbe;
  llm: FakeLlmClient;
  tts: FakeTtsProvider;
  renderer: FakeRenderer;
  encoder: FakeEncoder;
  mediaProbe: FakeMediaProbe;
  youtube: FakeYouTubeClient;
  wikipedia: FakeWikipediaClient;
  /** The Topic bank directory (`topics/` in the repository). */
  topicsDir: string;
  logLines: string[];
  runOnce(): Promise<RunOutcome>;
  /** Writes `topics/<name>` (a YAML file or `sources/<slug>/<n>.md`) for the next topics command. */
  writeTopicsFile(name: string, content: string): void;
  /** Deletes `topics/<name>`. */
  removeTopicsFile(name: string): void;
  /** Runs `topics sync` or `topics refresh <slug>` as the CLI would. */
  topics(command: TopicsCommand): Promise<TopicsOutcome>;
  /** Starts the approver process once (startup recovery runs here) and returns it. */
  startApprover(): Promise<Approver>;
  /** Stops the running approver, as a crash or restart would, and starts a new one. */
  restartApprover(): Promise<Approver>;
  /** Feeds one Telegram update to the approver, as its long-polling loop would. */
  handleUpdate(update: TelegramUpdate): Promise<void>;
  /**
   * Presses an inline button as the operator (or as `from` / in `chat` when given) and waits
   * for the work it started in the background, such as an upload.
   */
  press(button: InlineButton, as?: { userId?: string; chatId?: string }): Promise<void>;
  /** Sends a text message as the operator, as a reply to `replyToMessageId` when given. */
  reply(text: string, replyToMessageId?: number, as?: { userId?: string; chatId?: string }): Promise<void>;
  /**
   * Seeds the fixture Topic and scripts the fake LLM to return its canned brief and script,
   * or the script `withScript` derives from the canned one.
   */
  seedFixture(withScript?: (canned: Script) => Script): { topicId: number; snapshotId: number };
  /** Opens the scenario's real SQLite file for assertions on the resulting state. */
  openDb(): Database.Database;
  /** Opens it for writing, to set up states the pipeline has not produced itself. */
  openWritableDb(): Database.Database;
}

/** A fresh data directory with a real SQLite file and fakes for every external system. */
export async function createScenario(): Promise<Scenario> {
  const dataDir = mkdtempSync(join(tmpdir(), 'shorts-scenario-'));
  const topicsDir = mkdtempSync(join(tmpdir(), 'shorts-topics-'));
  const assetsDir = mkdtempSync(join(tmpdir(), 'shorts-assets-'));
  writeTestAudioAssets(assetsDir);
  const openConnections: Database.Database[] = [];
  let approver: Approver | undefined;
  let nextUpdateId = 1;
  cleanups.push(() => {
    approver?.close();
    for (const db of openConnections) db.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(topicsDir, { recursive: true, force: true });
    rmSync(assetsDir, { recursive: true, force: true });
  });

  const scenario: Scenario = {
    dataDir,
    assetsDir,
    env: validEnv(dataDir, await freePort()),
    telegram: new FakeTelegramClient(),
    clock: new FakeClock(),
    random: new FakeRandomSource(7),
    systemProbe: new FakeSystemProbe(),
    llm: new FakeLlmClient(),
    tts: new FakeTtsProvider(),
    renderer: new FakeRenderer(),
    encoder: new FakeEncoder(),
    mediaProbe: new FakeMediaProbe(),
    youtube: new FakeYouTubeClient(),
    wikipedia: new FakeWikipediaClient(),
    topicsDir,
    logLines: [],
    runOnce: () =>
      runOnce({
        env: scenario.env,
        assetsDir: scenario.assetsDir,
        ports: {
          telegram: scenario.telegram,
          clock: scenario.clock,
          random: scenario.random,
          systemProbe: scenario.systemProbe,
        },
        workPorts: () => ({
          llm: scenario.llm,
          tts: scenario.tts,
          renderer: scenario.renderer,
          encoder: scenario.encoder,
          mediaProbe: scenario.mediaProbe,
        }),
        logSink: { write: (line) => scenario.logLines.push(line) },
      }),
    writeTopicsFile: (name, content) => {
      const file = join(topicsDir, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    },
    removeTopicsFile: (name) => rmSync(join(topicsDir, name)),
    topics: (command) =>
      runTopics({
        env: scenario.env,
        topicsDir,
        command,
        ports: { wikipedia: scenario.wikipedia, clock: scenario.clock },
        output: { write: (line) => scenario.logLines.push(line) },
      }),
    startApprover: async () => {
      approver ??= await openApprover({
        env: scenario.env,
        ports: {
          telegram: scenario.telegram,
          clock: scenario.clock,
          random: scenario.random,
          llm: () => scenario.llm,
          youtube: () => scenario.youtube,
        },
        logSink: { write: (line) => scenario.logLines.push(line) },
      });
      return approver;
    },
    restartApprover: async () => {
      approver?.close();
      approver = undefined;
      return scenario.startApprover();
    },
    handleUpdate: async (update) => (await scenario.startApprover()).handleUpdate(update),
    press: async (button, as = {}) => {
      await scenario.handleUpdate({
        updateId: nextUpdateId++,
        kind: 'callback_query',
        callbackQueryId: `cq${nextUpdateId}`,
        from: { id: as.userId ?? OPERATOR.userId },
        chat: { id: as.chatId ?? OPERATOR.chatId },
        messageId: 1,
        data: button.callbackData,
      });
      await (await scenario.startApprover()).settled();
    },
    reply: async (text, replyToMessageId, as = {}) => {
      await scenario.handleUpdate({
        updateId: nextUpdateId++,
        kind: 'message',
        from: { id: as.userId ?? OPERATOR.userId },
        chat: { id: as.chatId ?? OPERATOR.chatId },
        messageId: 5000 + nextUpdateId,
        text,
        ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
      });
      await (await scenario.startApprover()).settled();
    },
    seedFixture: (withScript = (canned) => canned) => {
      const db = openDatabase(join(dataDir, 'system.db'));
      try {
        const seeded = seedFixtureTopic(db, scenario.clock);
        scenario.llm.respond('brief', { output: cannedBrief() });
        scenario.llm.respond('script', { output: toGeneratedScript(withScript(cannedScript(seeded.snapshotId, 25))) });
        return seeded;
      } finally {
        db.close();
      }
    },
    openDb: () => {
      const db = new Database(join(dataDir, 'system.db'), { readonly: true });
      openConnections.push(db);
      return db;
    },
    openWritableDb: () => {
      const db = openDatabase(join(dataDir, 'system.db'));
      openConnections.push(db);
      return db;
    },
  };
  return scenario;
}

/** The inline buttons of a sent message, flattened, looked up by visible text. */
export function buttonsOf(message: { replyMarkup?: { kind: string; rows?: InlineButton[][] } } | undefined) {
  const rows = message?.replyMarkup?.kind === 'inline_keyboard' ? (message.replyMarkup.rows ?? []) : [];
  const buttons = rows.flat();
  return {
    all: buttons,
    named(text: RegExp): InlineButton {
      const button = buttons.find((candidate) => text.test(candidate.text));
      if (!button) throw new Error(`no button matching ${text}; have ${buttons.map((b) => b.text).join(', ')}`);
      return button;
    },
  };
}
