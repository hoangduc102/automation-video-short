import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SUPPORTED_BUCKETS } from '../domain/duration-bucket.ts';
import type { SystemProbe } from '../ports/system-probe.ts';
import { EnvReader, type Env } from './env-reader.ts';

/**
 * Typed configuration. Variable names and defaults are those of docs/plan-v3.md §15 and
 * .env.example. `approver` never needs Azure credentials or render binaries (ADR-0001).
 */
export interface CommonConfig {
  dataDir: string;
  llm: {
    groqApiKey: string;
    groqModel: string;
    groqFallbackModel: string;
    provider2: 'gemini';
    provider2Model: string;
    provider2Key: string;
  };
  telegram: {
    botToken: string;
    chatId: string;
    allowedUserIds: string[];
    /** Format is defined by ticket 18; kept raw until then. */
    quietHours: string | undefined;
  };
  youtube: {
    apiKey: string | undefined;
    oauthClientFile: string;
    tokenFile: string;
    testTokenFile: string;
    expectedChannelId: string;
    testExpectedChannelId: string;
    /** Measured in prerequisite P3 (ADR-0005); unset until then. */
    reconcileWaitMin: number | undefined;
    syntheticMediaFlag: boolean;
    /**
     * The channel uploads go to: the token file loaded and the channel ID it must belong to
     * (ADR-0013). Always the Test Channel until the launch guard of ticket 21 can enable the
     * Production Channel.
     */
    uploadTarget: UploadTarget;
  };
  ops: {
    warmupMode: boolean;
    maxInFlight: number;
    weeklyTarget: number;
    pendingTtlHours: number;
    /** Days a rejected Topic waits before it can be picked again (ADR-0009 §1, ADR-0015 §3). */
    rejectCooldownDays: number;
    /**
     * TOPIC_CATEGORY_WEIGHTS: integer weight per Topic category for weighted Topic choice; a
     * category not listed weighs 1, and weight 0 never picks it (operator decision, 2026-11-20).
     */
    categoryWeights: Readonly<Record<string, number>>;
    /** ANTI_REPETITION_N: approved or published videos the scriptwriter is shown (ADR-0009 §1, N=3). */
    antiRepetitionN: number;
    durationBuckets: number[];
    wpmBase: number;
    pauseMs: number;
    publishMaxPerDay: number;
    publishMinLeadMin: number;
    videoMaxrateKbps: number;
    telegramMaxMb: number;
    minFreeRamMb: number;
    minFreeDiskGb: number;
  };
  time: {
    publishTimezone: string;
    quotaTimezone: string;
    publishSlots: string[];
  };
}

export interface PipelineConfig extends CommonConfig {
  tts: { azureKey: string; azureRegion: string; voice: string; ratePct: number };
  binaries: {
    /** Resolved browser for the Renderer. */
    browserPath: string;
    chromiumFlags: string[];
    ffmpeg: string;
    ffprobe: string;
    /**
     * REMOTION_BUNDLE_DIR: the Remotion bundle built once with the image (plan §9). Unset on
     * Windows, where the Renderer bundles the project once per process.
     */
    remotionBundle?: string;
  };
}

export type ApproverConfig = CommonConfig;

export interface UploadTarget {
  channel: 'test' | 'production';
  tokenFile: string;
  expectedChannelId: string;
}

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Configuration invalid:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

export const DEFAULT_RUN_LOCK_PORT = 58432;

/** RUN_LOCK_PORT is read on its own: the Run Lock is taken before anything else (ADR-0008). */
export function readRunLockPort(env: Env): number {
  const reader = new EnvReader(env);
  const port = reader.int('RUN_LOCK_PORT', DEFAULT_RUN_LOCK_PORT, { min: 1024, max: 65535 });
  return valid(reader, port);
}

/**
 * DATA_DIR resolved against the working directory (the CLI switches to the project root
 * first); read before migrations run.
 */
export function readDataDir(env: Env): string {
  return dataDirFrom(new EnvReader(env));
}

/**
 * The operator chat for an alert when the run fails before the full configuration is loaded
 * (for example the database cannot be opened). Null when TELEGRAM_CHAT_ID itself is unusable.
 */
export function readAlertChatId(env: Env): string | null {
  const reader = new EnvReader(env);
  const chatId = reader.requiredId('TELEGRAM_CHAT_ID');
  return reader.issues.length === 0 ? chatId : null;
}

function dataDirFrom(reader: EnvReader): string {
  return resolve(reader.string('DATA_DIR', './data'));
}

function valid<T>(reader: EnvReader, value: T): T {
  if (reader.issues.length > 0) throw new ConfigError(reader.issues);
  return value;
}

export function loadPipelineConfig(env: Env, probe: SystemProbe): PipelineConfig {
  const reader = new EnvReader(env);
  const common = readCommon(reader);
  const tts = {
    azureKey: reader.required('AZURE_SPEECH_KEY'),
    azureRegion: reader.required('AZURE_SPEECH_REGION'),
    voice: reader.string('AZURE_VOICE', 'en-US-AndrewNeural'),
    ratePct: reader.percent('TTS_RATE', 8),
  };
  const binaries = readBinaries(reader, probe);
  return valid(reader, { ...common, tts, binaries });
}

export function loadApproverConfig(env: Env): ApproverConfig {
  const reader = new EnvReader(env);
  const common = readCommon(reader);
  return valid(reader, common);
}

function readCommon(reader: EnvReader): CommonConfig {
  return {
    dataDir: dataDirFrom(reader),
    llm: {
      groqApiKey: reader.required('GROQ_API_KEY'),
      groqModel: reader.string('GROQ_MODEL', 'openai/gpt-oss-120b'),
      groqFallbackModel: reader.string('GROQ_FALLBACK_MODEL', 'openai/gpt-oss-20b'),
      provider2: reader.oneOf('LLM_PROVIDER_2', ['gemini'], 'gemini'),
      provider2Model: reader.string('LLM_PROVIDER_2_MODEL', 'gemini-3.5-flash-lite'),
      provider2Key: reader.required('LLM_PROVIDER_2_KEY'),
    },
    telegram: {
      botToken: reader.required('TELEGRAM_BOT_TOKEN'),
      chatId: reader.requiredId('TELEGRAM_CHAT_ID'),
      allowedUserIds: reader.requiredIdList('TELEGRAM_ALLOWED_USER_IDS'),
      quietHours: reader.raw('NOTIFY_QUIET_HOURS'),
    },
    youtube: readYouTube(reader),
    ops: {
      warmupMode: reader.bool('WARMUP_MODE', true),
      maxInFlight: reader.int('MAX_IN_FLIGHT', 2, { min: 1 }),
      weeklyTarget: reader.int('WEEKLY_TARGET', 4, { min: 1 }),
      pendingTtlHours: reader.int('PENDING_TTL_HOURS', 48, { min: 1 }),
      rejectCooldownDays: reader.int('REJECT_COOLDOWN_DAYS', 14, { min: 0 }),
      categoryWeights: readCategoryWeights(reader),
      antiRepetitionN: reader.int('ANTI_REPETITION_N', 3, { min: 1, max: 20 }),
      durationBuckets: readDurationBuckets(reader),
      wpmBase: reader.number('WPM_BASE', 2.6, { min: 0.5, max: 10 }),
      pauseMs: reader.int('PAUSE_MS', 250, { min: 0 }),
      publishMaxPerDay: reader.int('PUBLISH_MAX_PER_DAY', 1, { min: 1 }),
      publishMinLeadMin: reader.int('PUBLISH_MIN_LEAD_MIN', 60, { min: 0 }),
      videoMaxrateKbps: reader.int('VIDEO_MAXRATE_KBPS', 4500, { min: 100 }),
      telegramMaxMb: reader.int('TELEGRAM_MAX_MB', 45, { min: 1, max: 50 }),
      minFreeRamMb: reader.int('MIN_FREE_RAM_MB', 3000, { min: 0 }),
      minFreeDiskGb: reader.int('MIN_FREE_DISK_GB', 5, { min: 0 }),
    },
    time: {
      publishTimezone: reader.timezone('PUBLISH_TIMEZONE', 'America/New_York'),
      quotaTimezone: reader.timezone('QUOTA_TIMEZONE', 'America/Los_Angeles'),
      publishSlots: reader.timeList('PUBLISH_SLOTS', ['19:00', '20:00', '21:00']),
    },
  };
}

/**
 * Only the buckets whose scene and word bounds are calibrated in ADR-0011 can be scripted
 * (operator decision 2026-11-19), each at most once.
 */
function readDurationBuckets(reader: EnvReader): number[] {
  const buckets = reader.intList('DURATION_BUCKETS', SUPPORTED_BUCKETS);
  const unsupported = buckets.filter((bucket) => !SUPPORTED_BUCKETS.includes(bucket));
  if (unsupported.length > 0) {
    reader.addIssue(`DURATION_BUCKETS has ${unsupported.join(', ')}; only ${SUPPORTED_BUCKETS.join(', ')} are supported (ADR-0011)`);
  } else if (new Set(buckets).size !== buckets.length) {
    reader.addIssue('DURATION_BUCKETS must not repeat a bucket');
  }
  return buckets;
}

/** `pricing:3,scarcity:1`: Topic categories as in `topics/*.yaml`, each with a weight 0–100. */
function readCategoryWeights(reader: EnvReader): Record<string, number> {
  const value = reader.raw('TOPIC_CATEGORY_WEIGHTS');
  const weights: Record<string, number> = {};
  if (value === undefined) return weights;
  for (const part of value.split(',')) {
    const match = /^\s*([^:,]*[^:,\s])\s*:\s*(\d{1,3})\s*$/.exec(part);
    if (match === null || Number(match[2]) > 100 || Object.hasOwn(weights, match[1]!)) {
      reader.addIssue('TOPIC_CATEGORY_WEIGHTS must be a comma-separated list of category:weight, each category once, weights 0–100');
      return {};
    }
    weights[match[1]!] = Number(match[2]);
  }
  return weights;
}

/** Both channel IDs must be set and differ, so a token can never be checked against the wrong one (ADR-0013). */
function readYouTube(reader: EnvReader): CommonConfig['youtube'] {
  const expectedChannelId = reader.required('YT_EXPECTED_CHANNEL_ID');
  const testExpectedChannelId = reader.required('YT_TEST_EXPECTED_CHANNEL_ID');
  if (expectedChannelId !== '' && expectedChannelId === testExpectedChannelId) {
    reader.addIssue('YT_EXPECTED_CHANNEL_ID and YT_TEST_EXPECTED_CHANNEL_ID must differ');
  }
  // Secrets default to DATA_DIR/secrets (plan §3), so moving DATA_DIR moves them too.
  const secretsDir = join(dataDirFrom(reader), 'secrets');
  const testTokenFile = resolve(reader.string('YT_TEST_TOKEN_FILE', join(secretsDir, 'oauth_token.test.json')));
  return {
    apiKey: reader.raw('YT_API_KEY'),
    oauthClientFile: resolve(reader.string('YT_OAUTH_CLIENT_FILE', join(secretsDir, 'client_secret.json'))),
    tokenFile: resolve(reader.string('YT_TOKEN_FILE', join(secretsDir, 'oauth_token.json'))),
    testTokenFile,
    expectedChannelId,
    testExpectedChannelId,
    reconcileWaitMin: reader.optionalInt('UPLOAD_RECONCILE_WAIT_MIN', { min: 0 }),
    syntheticMediaFlag: reader.bool('SYNTHETIC_MEDIA_FLAG', true),
    uploadTarget: { channel: 'test', tokenFile: testTokenFile, expectedChannelId: testExpectedChannelId },
  };
}

function readBinaries(reader: EnvReader, probe: SystemProbe): PipelineConfig['binaries'] {
  const ffmpeg = reader.raw('FFMPEG_PATH') ?? 'ffmpeg';
  const ffprobe = reader.raw('FFPROBE_PATH') ?? 'ffprobe';
  if (!probe.canRunExecutable(ffmpeg)) {
    reader.addIssue(`FFmpeg not found: could not run "${ffmpeg}"; install it or set FFMPEG_PATH`);
  }
  if (!probe.canRunExecutable(ffprobe)) {
    reader.addIssue(`FFprobe not found: could not run "${ffprobe}"; install it or set FFPROBE_PATH`);
  }
  const configuredBrowser = reader.raw('CHROMIUM_EXECUTABLE_PATH');
  const browserPath = probe.findBrowser(configuredBrowser);
  if (browserPath === null) {
    reader.addIssue(
      configuredBrowser === undefined
        ? 'Browser not found: no renderer-managed browser is installed; install it or set CHROMIUM_EXECUTABLE_PATH'
        : `Browser not found at "${configuredBrowser}"; fix CHROMIUM_EXECUTABLE_PATH`,
    );
  }
  const remotionBundle = reader.raw('REMOTION_BUNDLE_DIR');
  if (remotionBundle !== undefined && !existsSync(join(remotionBundle, 'index.html'))) {
    reader.addIssue(`Remotion bundle not found in "${remotionBundle}"; rebuild the image or fix REMOTION_BUNDLE_DIR`);
  }
  return {
    browserPath: browserPath ?? '',
    chromiumFlags: (reader.raw('CHROMIUM_FLAGS') ?? '').split(/\s+/).filter(Boolean),
    ffmpeg,
    ffprobe,
    ...(remotionBundle === undefined ? {} : { remotionBundle: resolve(remotionBundle) }),
  };
}
