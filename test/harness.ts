import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach } from 'vitest';
import { runOnce, type RunOutcome } from '../src/pipeline/run-once.ts';
import { FakeClock } from './fakes/fake-clock.ts';
import { FakeRandomSource } from './fakes/fake-random.ts';
import { FakeSystemProbe } from './fakes/fake-system-probe.ts';
import { FakeTelegramClient } from './fakes/fake-telegram.ts';

export const TEST_SECRETS = {
  GROQ_API_KEY: 'gsk_testGroqKey0123456789abcdefghijklmnop',
  LLM_PROVIDER_2_KEY: 'AIzaTestGeminiKey0123456789abcdefghijk',
  AZURE_SPEECH_KEY: 'azure0123456789abcdef0123456789ab',
  TELEGRAM_BOT_TOKEN: '7123456789:AAFakeBotTokenForTests_0123456789abcd',
  YT_API_KEY: 'AIzaTestYouTubeKey0123456789abcdefghij',
} as const;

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
    TELEGRAM_CHAT_ID: '111222333',
    TELEGRAM_ALLOWED_USER_IDS: '111222333',
    YT_EXPECTED_CHANNEL_ID: 'UCproductionChannel000001',
    YT_TEST_EXPECTED_CHANNEL_ID: 'UCtestChannel00000000001',
    SYNTHETIC_MEDIA_FLAG: 'true',
    DATA_DIR: dataDir,
    CHROMIUM_EXECUTABLE_PATH: '',
    FFMPEG_PATH: '',
    FFPROBE_PATH: '',
    RUN_LOCK_PORT: String(runLockPort),
  };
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
  env: Record<string, string | undefined>;
  telegram: FakeTelegramClient;
  clock: FakeClock;
  random: FakeRandomSource;
  systemProbe: FakeSystemProbe;
  logLines: string[];
  runOnce(): Promise<RunOutcome>;
  /** Opens the scenario's real SQLite file for assertions on the resulting state. */
  openDb(): Database.Database;
}

/** A fresh data directory with a real SQLite file and fakes for every external system. */
export async function createScenario(): Promise<Scenario> {
  const dataDir = mkdtempSync(join(tmpdir(), 'shorts-scenario-'));
  const openConnections: Database.Database[] = [];
  cleanups.push(() => {
    for (const db of openConnections) db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const scenario: Scenario = {
    dataDir,
    env: validEnv(dataDir, await freePort()),
    telegram: new FakeTelegramClient(),
    clock: new FakeClock(),
    random: new FakeRandomSource(7),
    systemProbe: new FakeSystemProbe(),
    logLines: [],
    runOnce: () =>
      runOnce({
        env: scenario.env,
        ports: {
          telegram: scenario.telegram,
          clock: scenario.clock,
          random: scenario.random,
          systemProbe: scenario.systemProbe,
        },
        logSink: { write: (line) => scenario.logLines.push(line) },
      }),
    openDb: () => {
      const db = new Database(join(dataDir, 'system.db'), { readonly: true });
      openConnections.push(db);
      return db;
    },
  };
  return scenario;
}
