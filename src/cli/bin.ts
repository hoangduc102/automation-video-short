import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { AzureTtsProvider } from '../adapters/azure-tts.ts';
import { CannedLlmClient } from '../adapters/dev/canned-llm.ts';
import { SilentTtsProvider } from '../adapters/dev/silent-tts.ts';
import { FfmpegEncoder, FfprobeMediaProbe } from '../adapters/ffmpeg.ts';
import { GeminiLlmClient } from '../adapters/gemini-http.ts';
import { GroqLlmClient } from '../adapters/groq-http.ts';
import { ProviderRouterLlmClient } from '../adapters/llm-router.ts';
import { bundleRemotionProject, RemotionRenderer } from '../adapters/remotion-renderer.ts';
import { NodeSystemProbe, cryptoRandomSource, systemClock } from '../adapters/system.ts';
import { GrammyTelegramClient } from '../adapters/telegram-grammy.ts';
import { HttpWikipediaClient } from '../adapters/wikipedia-http.ts';
import { HttpYouTubeClient } from '../adapters/youtube-http.ts';
import { runApprover } from '../approver/approver.ts';
import { readDataDir, type CommonConfig, type PipelineConfig } from '../config/config.ts';
import { EnvReader, type Env } from '../config/env-reader.ts';
import { databaseFile, openDatabase } from '../db/database.ts';
import { seedFixtureTopic } from '../dev/seed.ts';
import { runSmoke } from '../dev/smoke.ts';
import type { LogSink } from '../logging/logger.ts';
import type { LlmClient } from '../ports/llm.ts';
import type { TtsProvider } from '../ports/tts.ts';
import { runOnce, type WorkPorts } from '../pipeline/run-once.ts';
import { ExitCode } from '../process/exit-codes.ts';
import { runTopics, type TopicsCommand } from '../topics/run-topics.ts';

/** This file lives at `<project>/src/cli/bin.ts`. */
const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** Fonts come from node_modules; music, SFX and their licenses from here (plan §8, §9). */
const ASSETS_DIR = join(PROJECT_ROOT, 'assets');
const COMMANDS = ['run-once', 'approver', 'topics', 'seed-fixture', 'ensure-browser', 'smoke', 'bundle-remotion'] as const;
type Command = (typeof COMMANDS)[number];
const USAGE = `Usage: bin.ts <${COMMANDS.join(' | ')}>\n       bin.ts topics sync\n       bin.ts topics refresh <slug>`;

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const topicsCommand = command === 'topics' ? parseTopicsCommand(rest) : null;
  if (!COMMANDS.includes(command as Command) || (command === 'topics' ? topicsCommand === null : rest.length > 0)) {
    process.stderr.write(`${USAGE}\n`);
    return ExitCode.USAGE;
  }
  // An explicit ENV_FILE is relative to where the command was typed; everything else (the
  // default .env, DATA_DIR, the renderer's browser) is relative to the project root, so a
  // Task Scheduler task without a "Start in" folder (cwd C:\Windows\System32) still works.
  const envFile = process.env.ENV_FILE === undefined ? undefined : resolve(process.env.ENV_FILE);
  process.chdir(PROJECT_ROOT);
  // Neither reads the env file: the smoke run has no secrets and its own data directory, and
  // the image build bundles Remotion before any .env could exist.
  const cmd = command as Command;
  if (cmd === 'smoke') return smoke();
  if (cmd === 'bundle-remotion') return bundleRemotion();
  const env = loadEnv(envFile ?? resolve('.env'));
  const dataDir = readDataDir(env);
  // Trimmed exactly as configuration validation reads it.
  const telegram = new GrammyTelegramClient(new EnvReader(env).raw('TELEGRAM_BOT_TOKEN') ?? '');

  switch (cmd) {
    case 'ensure-browser': {
      // Downloads Remotion's managed Chrome Headless Shell into node_modules/.remotion (ADR-0008).
      const { ensureBrowser } = await import('@remotion/renderer');
      const status = await ensureBrowser();
      process.stdout.write(`browser: ${JSON.stringify(status)}\n`);
      return 0;
    }
    case 'topics': {
      // The Topic bank lives in git at <project>/topics (plan §6.1); the cwd is the project root.
      const outcome = await runTopics({
        env,
        topicsDir: resolve('topics'),
        command: topicsCommand!,
        ports: { wikipedia: new HttpWikipediaClient(), clock: systemClock },
        output: { write: (line) => process.stdout.write(`${line}\n`) },
      });
      return outcome.exitCode;
    }
    case 'seed-fixture': {
      // Dev only: the fixture Topic without a Topic bank (walking skeleton, smoke run).
      const db = openDatabase(databaseFile(dataDir));
      try {
        const seeded = seedFixtureTopic(db, systemClock);
        process.stdout.write(`fixture Topic ${seeded.topicId} with Source Snapshot ${seeded.snapshotId} is ready\n`);
        return 0;
      } finally {
        db.close();
      }
    }
    case 'run-once': {
      const outcome = await runOnce({
        env,
        assetsDir: ASSETS_DIR,
        ports: { telegram, clock: systemClock, random: cryptoRandomSource, systemProbe: new NodeSystemProbe(PROJECT_ROOT) },
        workPorts: (config) =>
          workPorts(config, providerLlm(config), azureTts(config)),
        logSink: fileAndStderrSink(join(dataDir, 'logs', 'pipeline.log')),
      });
      return outcome.exitCode;
    }
    case 'approver': {
      const stop = new AbortController();
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) process.once(signal, () => stop.abort());
      return runApprover({
        env,
        // Real uploads, bound to the Test Channel token until the launch guard (ticket 21).
        // Nothing is uploaded until the operator presses a Gate 2 publish button.
        ports: {
          telegram,
          clock: systemClock,
          random: cryptoRandomSource,
          // Layer 2 re-verifies Gate 1 edits on Groq and Gemini (ADR-0001 §3, ADR-0003).
          llm: (config) => providerLlm(config),
          youtube: (config) =>
            new HttpYouTubeClient({
              oauthClientFile: config.youtube.oauthClientFile,
              tokenFile: config.youtube.uploadTarget.tokenFile,
              clock: systemClock,
            }),
        },
        logSink: fileAndStderrSink(join(dataDir, 'logs', 'approver.log')),
        signal: stop.signal,
      });
    }
  }
}

/** Groq and Gemini behind one client (ADR-0003). */
function providerLlm(config: CommonConfig): LlmClient {
  return new ProviderRouterLlmClient({
    groq: new GroqLlmClient({ apiKey: config.llm.groqApiKey }),
    gemini: new GeminiLlmClient({ apiKey: config.llm.provider2Key }),
  });
}

function parseTopicsCommand(args: string[]): TopicsCommand | null {
  if (args.length === 1 && args[0] === 'sync') return { kind: 'sync' };
  if (args.length === 2 && args[0] === 'refresh' && args[1] !== undefined) return { kind: 'refresh', slug: args[1] };
  return null;
}

/** The locked Channel Voice on Azure (ADR-0017). */
function azureTts(config: PipelineConfig): TtsProvider {
  return new AzureTtsProvider({ key: config.tts.azureKey, region: config.tts.azureRegion, voice: config.tts.voice });
}

/**
 * The working ports with the given LLM and voice: Groq, Gemini and Azure for `run-once`
 * (ADR-0003, ADR-0017); canned fixture answers and a silent voice for the smoke run, which
 * has no secrets.
 */
function workPorts(config: PipelineConfig, llm: LlmClient, tts: TtsProvider): WorkPorts {
  return {
    llm,
    tts,
    renderer: new RemotionRenderer({
      browserExecutable: config.binaries.browserPath,
      chromiumFlags: config.binaries.chromiumFlags,
      ...(config.binaries.remotionBundle === undefined ? {} : { bundleDir: config.binaries.remotionBundle }),
      clock: systemClock,
    }),
    encoder: new FfmpegEncoder(config.binaries.ffmpeg),
    mediaProbe: new FfprobeMediaProbe(config.binaries.ffprobe),
  };
}

/**
 * Prerequisite P1 (ticket 03): the walking skeleton on mock data in a fresh temporary data
 * directory, rendering one scene with the real Remotion, browser and FFmpeg. Prints the
 * result as one JSON line; exit 0 only when the video reached Gate 2 with its final file.
 */
async function smoke(): Promise<number> {
  const dataDir = mkdtempSync(join(tmpdir(), 'shorts-smoke-'));
  process.stderr.write(`smoke: data directory ${dataDir}\n`);
  try {
    const result = await runSmoke({
      dataDir,
      assetsDir: ASSETS_DIR,
      runLockPort: await freeLoopbackPort(),
      hostEnv: process.env,
      ports: { clock: systemClock, random: cryptoRandomSource, systemProbe: new NodeSystemProbe(PROJECT_ROOT) },
      workPorts: (config) => workPorts(config, new CannedLlmClient(), new SilentTtsProvider()),
      logSink: { write: (line) => process.stderr.write(`${line}\n`) },
    });
    process.stdout.write(`smoke: ok ${JSON.stringify({ platform: `${process.platform}-${process.arch}`, node: process.version, ...result })}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`smoke: FAILED: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

/** Image build step (plan §9): bundles the Remotion project into REMOTION_BUNDLE_DIR. */
async function bundleRemotion(): Promise<number> {
  const outDir = process.env.REMOTION_BUNDLE_DIR?.trim();
  if (!outDir) {
    process.stderr.write('bundle-remotion: set REMOTION_BUNDLE_DIR to the output directory\n');
    return ExitCode.USAGE;
  }
  process.stdout.write(`bundle-remotion: ${await bundleRemotionProject(resolve(outDir))}\n`);
  return 0;
}

function freeLoopbackPort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0 }, () => {
      const address = server.address();
      server.close(() => (typeof address === 'object' && address !== null ? resolvePort(address.port) : reject(new Error('no port'))));
    });
  });
}

/**
 * The process environment, completed from the env file (`ENV_FILE`, default `<project>/.env`)
 * when it exists. Variables already set in the environment win over the file.
 */
function loadEnv(file: string): Env {
  if (!existsSync(file)) {
    process.stderr.write(`note: env file ${file} not found; using the process environment only\n`);
    return { ...process.env };
  }
  return { ...parseEnv(readFileSync(file, 'utf8')), ...process.env };
}

/** Log lines are already redacted by the logger before they reach a sink. */
function fileAndStderrSink(file: string): LogSink {
  mkdirSync(dirname(file), { recursive: true });
  return {
    write(line) {
      process.stderr.write(`${line}\n`);
      appendFileSync(file, `${line}\n`);
    },
  };
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    // Only reached for errors outside the redacting logger (e.g. an unreadable env file).
    process.stderr.write(`fatal: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
