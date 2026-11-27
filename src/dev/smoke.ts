import { existsSync, statSync } from 'node:fs';
import { CannedLlmClient } from '../adapters/dev/canned-llm.ts';
import { DryRunYouTubeClient } from '../adapters/dev/dry-run-youtube.ts';
import { RecordingTelegramClient } from '../adapters/dev/recording-telegram.ts';
import { openApprover } from '../approver/approver.ts';
import type { PipelineConfig } from '../config/config.ts';
import type { Env } from '../config/env-reader.ts';
import { databaseFile, openDatabase } from '../db/database.ts';
import { GateAction } from '../gates/callback-data.ts';
import type { LogSink } from '../logging/logger.ts';
import { runOnce, type CorePorts, type WorkPorts } from '../pipeline/run-once.ts';
import { pendingPaths } from '../storage/paths.ts';
import { seedFixtureTopic } from './seed.ts';

/**
 * The binary and bundle settings the smoke run takes from the real environment (ADR-0008 §3),
 * plus the pre-render resource thresholds, so a smoke run on a busy machine can lower them.
 */
export const SMOKE_PASSTHROUGH_KEYS = [
  'CHROMIUM_EXECUTABLE_PATH',
  'CHROMIUM_FLAGS',
  'FFMPEG_PATH',
  'FFPROBE_PATH',
  'REMOTION_BUNDLE_DIR',
  'MIN_FREE_RAM_MB',
  'MIN_FREE_DISK_GB',
] as const;

const SMOKE_OPERATOR = '100000001';

export interface SmokeDeps {
  /** An empty data directory the smoke run owns; never the operator's real DATA_DIR. */
  dataDir: string;
  /** The project's `assets/`: the smoke video mixes the bundled, licensed music and SFX. */
  assetsDir: string;
  /** A loopback port nothing else uses, so the smoke run never meets a real run's Run Lock. */
  runLockPort: number;
  /** Only SMOKE_PASSTHROUGH_KEYS are read from it; secrets are placeholders. */
  hostEnv: Env;
  /** Every core port except Telegram, which the smoke run keeps in memory. */
  ports: Omit<CorePorts, 'telegram'>;
  /** The real Renderer, Encoder and MediaProbe; LLM and TTS are the walking-skeleton stand-ins. */
  workPorts: (config: PipelineConfig) => WorkPorts;
  logSink: LogSink;
}

export interface SmokeResult {
  videoId: string;
  finalPath: string;
  fileBytes: number;
  durationMs: number;
  renderSeconds: number;
}

/**
 * Prerequisite P1 (ticket 03, ADR-0008 §4): `run-once` on mock data rendering one scene.
 * Drives the walking skeleton through its two real entry points with a fresh SQLite file:
 * `runOnce()` scripts the fixture Topic to Gate 1, `approver.handleUpdate()` presses
 * "Duyệt kịch bản", and a second `runOnce()` narrates (silent TTS), renders with Remotion
 * and Chromium, and encodes with FFmpeg up to Gate 2. Telegram is in memory, YouTube is the
 * dry run, and no real secret or `.env` is read. Throws on any step that does not succeed.
 */
export async function runSmoke(deps: SmokeDeps): Promise<SmokeResult> {
  const env = smokeEnv(deps);
  const telegram = new RecordingTelegramClient();
  const pipeline = () =>
    runOnce({
      env,
      assetsDir: deps.assetsDir,
      ports: { ...deps.ports, telegram },
      workPorts: deps.workPorts,
      logSink: deps.logSink,
    });

  const db = openDatabase(databaseFile(deps.dataDir));
  try {
    seedFixtureTopic(db, deps.ports.clock);
  } finally {
    db.close();
  }

  const scripted = await pipeline();
  if (scripted.exitCode !== 0) throw new Error(`the first run-once (to Gate 1) exited ${scripted.exitCode}`);
  const gate1 = telegram.messages.find((message) => message.replyMarkup?.kind === 'inline_keyboard');
  const approve =
    gate1?.replyMarkup?.kind === 'inline_keyboard'
      ? gate1.replyMarkup.rows.flat().find((button) => button.callbackData.startsWith(`${GateAction.APPROVE_SCRIPT}:`))
      : undefined;
  if (gate1 === undefined || approve === undefined) throw new Error('run-once sent no Gate 1 message with an approve button');

  const approver = await openApprover({
    env,
    ports: {
      telegram,
      clock: deps.ports.clock,
      random: deps.ports.random,
      llm: () => new CannedLlmClient(),
      youtube: () => new DryRunYouTubeClient(),
    },
    logSink: deps.logSink,
  });
  try {
    await approver.handleUpdate({
      updateId: 1,
      kind: 'callback_query',
      callbackQueryId: 'smoke-approve-script',
      from: { id: SMOKE_OPERATOR },
      chat: { id: SMOKE_OPERATOR },
      messageId: gate1.messageId,
      data: approve.callbackData,
    });
    await approver.settled();
  } finally {
    approver.close();
  }

  const produced = await pipeline();
  if (produced.exitCode !== 0) throw new Error(`the second run-once (render) exited ${produced.exitCode}`);
  return readResult(deps.dataDir, telegram);
}

function readResult(dataDir: string, telegram: RecordingTelegramClient): SmokeResult {
  const db = openDatabase(databaseFile(dataDir));
  try {
    const video = db.prepare(`SELECT id, state, error, duration_ms, render_seconds FROM videos`).get() as
      | { id: string; state: string; error: string | null; duration_ms: number | null; render_seconds: number | null }
      | undefined;
    if (video === undefined) throw new Error('no video was admitted');
    if (video.state !== 'VIDEO_REVIEW') {
      throw new Error(`video ${video.id} ended in ${video.state}, not VIDEO_REVIEW: ${video.error ?? 'no error recorded'}`);
    }
    const finalPath = pendingPaths(dataDir, video.id).final;
    if (!existsSync(finalPath)) throw new Error(`video ${video.id} reached Gate 2 without ${finalPath}`);
    if (!telegram.videos.some((sent) => sent.filePath === finalPath)) throw new Error('no Gate 2 video was sent');
    return {
      videoId: video.id,
      finalPath,
      fileBytes: statSync(finalPath).size,
      durationMs: video.duration_ms ?? 0,
      renderSeconds: video.render_seconds ?? 0,
    };
  } finally {
    db.close();
  }
}

/** A complete configuration with placeholder secrets; only binary settings come from the host. */
function smokeEnv(deps: SmokeDeps): Env {
  const env: Env = {
    GROQ_API_KEY: 'smoke-placeholder-groq',
    LLM_PROVIDER_2_KEY: 'smoke-placeholder-gemini',
    AZURE_SPEECH_KEY: 'smoke-placeholder-azure',
    AZURE_SPEECH_REGION: 'smoke',
    TELEGRAM_BOT_TOKEN: 'smoke-placeholder-telegram',
    TELEGRAM_CHAT_ID: SMOKE_OPERATOR,
    TELEGRAM_ALLOWED_USER_IDS: SMOKE_OPERATOR,
    YT_EXPECTED_CHANNEL_ID: 'UCsmokeProductionPlaceholder',
    YT_TEST_EXPECTED_CHANNEL_ID: 'UCsmokeTestPlaceholder',
    DATA_DIR: deps.dataDir,
    RUN_LOCK_PORT: String(deps.runLockPort),
    // The canned script is a 25-second one; a Permuted Block would draw 35 or 50 two times in three.
    DURATION_BUCKETS: '25',
  };
  for (const key of SMOKE_PASSTHROUGH_KEYS) env[key] = deps.hostEnv[key];
  return env;
}
