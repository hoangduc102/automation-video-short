import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { CannedLlmClient } from '../adapters/dev/canned-llm.ts';
import { DryRunYouTubeClient } from '../adapters/dev/dry-run-youtube.ts';
import { SilentTtsProvider } from '../adapters/dev/silent-tts.ts';
import { FfmpegEncoder, FfprobeMediaProbe } from '../adapters/ffmpeg.ts';
import { RemotionRenderer } from '../adapters/remotion-renderer.ts';
import { NodeSystemProbe, cryptoRandomSource, systemClock } from '../adapters/system.ts';
import { GrammyTelegramClient } from '../adapters/telegram-grammy.ts';
import { runApprover } from '../approver/approver.ts';
import { readDataDir } from '../config/config.ts';
import { EnvReader, type Env } from '../config/env-reader.ts';
import { databaseFile, openDatabase } from '../db/database.ts';
import { seedFixtureTopic } from '../dev/seed.ts';
import type { LogSink } from '../logging/logger.ts';
import { runOnce } from '../pipeline/run-once.ts';

/** This file lives at `<project>/src/cli/bin.ts`. */
const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const COMMANDS = ['run-once', 'approver', 'seed-fixture', 'ensure-browser'] as const;
type Command = (typeof COMMANDS)[number];
const USAGE = `Usage: bin.ts <${COMMANDS.join(' | ')}>`;
const EX_USAGE = 64;

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (rest.length > 0 || !COMMANDS.includes(command as Command)) {
    process.stderr.write(`${USAGE}\n`);
    return EX_USAGE;
  }
  // An explicit ENV_FILE is relative to where the command was typed; everything else (the
  // default .env, DATA_DIR, the renderer's browser) is relative to the project root, so a
  // Task Scheduler task without a "Start in" folder (cwd C:\Windows\System32) still works.
  const envFile = process.env.ENV_FILE === undefined ? undefined : resolve(process.env.ENV_FILE);
  process.chdir(PROJECT_ROOT);
  const env = loadEnv(envFile ?? resolve('.env'));
  const dataDir = readDataDir(env);
  // Trimmed exactly as configuration validation reads it.
  const telegram = new GrammyTelegramClient(new EnvReader(env).raw('TELEGRAM_BOT_TOKEN') ?? '');

  switch (command as Command) {
    case 'ensure-browser': {
      // Downloads Remotion's managed Chrome Headless Shell into node_modules/.remotion (ADR-0008).
      const { ensureBrowser } = await import('@remotion/renderer');
      const status = await ensureBrowser();
      process.stdout.write(`browser: ${JSON.stringify(status)}\n`);
      return 0;
    }
    case 'seed-fixture': {
      // Stands in for `topics sync` (ticket 04) so the walking skeleton has a Topic.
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
        ports: { telegram, clock: systemClock, random: cryptoRandomSource, systemProbe: new NodeSystemProbe(PROJECT_ROOT) },
        // Walking skeleton (ticket 02): canned LLM and silent TTS; render and encode are real.
        workPorts: (config) => ({
          llm: new CannedLlmClient(),
          tts: new SilentTtsProvider(),
          renderer: new RemotionRenderer({
            browserExecutable: config.binaries.browserPath,
            chromiumFlags: config.binaries.chromiumFlags,
            clock: systemClock,
          }),
          encoder: new FfmpegEncoder(config.binaries.ffmpeg),
          mediaProbe: new FfprobeMediaProbe(config.binaries.ffprobe),
        }),
        logSink: fileAndStderrSink(join(dataDir, 'logs', 'pipeline.log')),
      });
      return outcome.exitCode;
    }
    case 'approver': {
      const stop = new AbortController();
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) process.once(signal, () => stop.abort());
      return runApprover({
        env,
        // Walking skeleton (ticket 02): uploads are a dry run that never contacts YouTube.
        ports: { telegram, clock: systemClock, random: cryptoRandomSource, youtube: new DryRunYouTubeClient() },
        logSink: fileAndStderrSink(join(dataDir, 'logs', 'approver.log')),
        signal: stop.signal,
      });
    }
  }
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
