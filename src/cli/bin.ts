import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { NodeSystemProbe, cryptoRandomSource, systemClock } from '../adapters/system.ts';
import { BotApiTelegramClient } from '../adapters/telegram-bot-api.ts';
import { runApprover } from '../approver/approver.ts';
import { readDataDir } from '../config/config.ts';
import { EnvReader, type Env } from '../config/env-reader.ts';
import type { LogSink } from '../logging/logger.ts';
import { runOnce } from '../pipeline/run-once.ts';

/** This file lives at `<project>/src/cli/bin.ts`. */
const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const USAGE = 'Usage: bin.ts <run-once | approver>';
const EX_USAGE = 64;

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (rest.length > 0 || (command !== 'run-once' && command !== 'approver')) {
    process.stderr.write(`${USAGE}\n`);
    return EX_USAGE;
  }
  // An explicit ENV_FILE is relative to where the command was typed; everything else (the
  // default .env, DATA_DIR, the renderer's browser) is relative to the project root, so a
  // Task Scheduler task without a "Start in" folder (cwd C:\Windows\System32) still works.
  const envFile = process.env.ENV_FILE === undefined ? undefined : resolve(process.env.ENV_FILE);
  process.chdir(PROJECT_ROOT);
  const env = loadEnv(envFile ?? resolve('.env'));
  const logSink = fileAndStderrSink(join(readDataDir(env), 'logs', `${command === 'run-once' ? 'pipeline' : 'approver'}.log`));

  if (command === 'run-once') {
    const outcome = await runOnce({
      env,
      ports: {
        // Trimmed exactly as configuration validation reads it.
        telegram: new BotApiTelegramClient(new EnvReader(env).raw('TELEGRAM_BOT_TOKEN') ?? ''),
        clock: systemClock,
        random: cryptoRandomSource,
        systemProbe: new NodeSystemProbe(PROJECT_ROOT),
      },
      logSink,
    });
    return outcome.exitCode;
  }

  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) process.once(signal, () => stop.abort());
  return runApprover({ env, ports: { clock: systemClock }, logSink, signal: stop.signal });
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
