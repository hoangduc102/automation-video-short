import {
  loadPipelineConfig,
  readAlertChatId,
  readDataDir,
  readRunLockPort,
  type PipelineConfig,
} from '../config/config.ts';
import type { Env } from '../config/env-reader.ts';
import { loadAudioLibrary, type AudioLibrary } from '../assets/audio-library.ts';
import { databaseFile, openDatabase } from '../db/database.ts';
import { createLogger, describeError, secretsFromEnv, type LogSink, type Logger } from '../logging/logger.ts';
import type { TelegramClient } from '../ports/telegram.ts';
import { escapeHtml } from '../telegram/html.ts';
import { ExitCode, exitOnConfigError } from '../process/exit-codes.ts';
import { checkModelHealth } from '../llm/health.ts';
import { ADMISSION_REFUSAL_NOTES, admissionRefusal, admissionRules, admitVideo, type AdmissionRefusal } from './admission.ts';
import type { CorePorts, PipelineContext, WorkPorts } from './context.ts';
import { resendUnsentDurationAlerts } from './narration.ts';
import { nextVideoToProduce, produceVideo, resendUnsentGate2 } from './production.ts';
import { RunReport } from './run-report.ts';
import { acquireRunLock } from './run-lock.ts';
import { resendUnsentGate1, scriptVideo } from './scripting.ts';

export type { CorePorts, PipelinePorts, WorkPorts } from './context.ts';

export interface PipelineDeps {
  env: Env;
  /** The bundled assets (`assets/`: LICENSES.md and audio/), checked before any work. */
  assetsDir: string;
  ports: CorePorts;
  /** Builds the working ports once the configuration is valid (tests return fakes). */
  workPorts: (config: PipelineConfig) => WorkPorts;
  logSink: LogSink;
}

export interface RunOutcome {
  exitCode: ExitCode;
}

/**
 * One `pipeline` run, in the order of the spec: Run Lock → migrations → configuration →
 * resend Gate 1 messages never sent → at most one unit of work (produce one approved video
 * first, otherwise LLM health check, then admit and script one new video) → run report →
 * exit. Startup recovery and sweeps arrive in later tickets.
 */
export async function runOnce(deps: PipelineDeps): Promise<RunOutcome> {
  const { env, ports } = deps;
  const log = createLogger({ sink: deps.logSink, clock: ports.clock, secrets: secretsFromEnv(env) });
  const report = new RunReport(ports.clock);

  let lockPort: number;
  try {
    lockPort = readRunLockPort(env);
  } catch (error) {
    return { exitCode: exitOnConfigError(log, error) };
  }
  let lock: Awaited<ReturnType<typeof acquireRunLock>>;
  try {
    lock = await acquireRunLock(lockPort);
  } catch (error) {
    // Not EADDRINUSE: e.g. EACCES on a port Windows reserves. Logged, never silent.
    log.error(`could not bind the Run Lock on 127.0.0.1:${lockPort}; choose another RUN_LOCK_PORT`, error);
    return { exitCode: ExitCode.FAILURE };
  }
  if (lock === null) {
    log.warn(`Run Lock on 127.0.0.1:${lockPort} is held by another run-once; exiting`);
    return { exitCode: ExitCode.RUN_LOCK_HELD };
  }
  log.info('Run Lock acquired');

  let config: PipelineConfig | undefined;
  try {
    const db = openDatabase(databaseFile(readDataDir(env)));
    try {
      let audio: AudioLibrary;
      try {
        config = loadPipelineConfig(env, ports.systemProbe);
        audio = loadAudioLibrary(deps.assetsDir);
      } catch (error) {
        return { exitCode: exitOnConfigError(log, error) };
      }
      const ctx: PipelineContext = { db, config, audio, ports: { ...ports, ...deps.workPorts(config) }, log, report };
      await doOneUnitOfWork(ctx);
      try {
        await ports.telegram.sendMessage({ chatId: config.telegram.chatId, text: report.format() });
      } catch (error) {
        // The work is done and recorded; a lost report must not turn the run into a failure.
        log.error('the run report was not sent', error);
      }
      log.info('run-once finished');
      return { exitCode: ExitCode.OK };
    } finally {
      db.close();
    }
  } catch (error) {
    log.error('run-once failed', error);
    // Migrations run before the configuration is loaded, so fall back to the chat ID alone.
    const chatId = config?.telegram.chatId ?? readAlertChatId(env);
    if (chatId !== null) await reportFailure(ports.telegram, chatId, log, error);
    return { exitCode: ExitCode.FAILURE };
  } finally {
    await lock.release();
  }
}

async function doOneUnitOfWork(ctx: PipelineContext): Promise<void> {
  await resendUnsentGate1(ctx);
  await resendUnsentGate2(ctx);
  await resendUnsentDurationAlerts(ctx);
  const approved = nextVideoToProduce(ctx);
  if (approved !== undefined) return produceVideo(ctx, approved);
  // The LLM health check costs requests, so it runs only when a video would be admitted,
  // and before admission, so a provider problem never creates a video (ticket 07).
  const rules = admissionRules(ctx.config);
  const refusal = admissionRefusal(ctx.db, ctx.ports.clock, rules);
  if (refusal !== null) return noteRefusal(ctx, refusal);
  const health = await ctx.report.step('llm health', () => checkModelHealth(ctx.ports.llm, ctx.config.llm));
  for (const alert of health.alerts) {
    ctx.log.warn(alert);
    ctx.report.note(ctx.log.redact(alert));
  }
  if (health.pool === null) return;
  const models = health.pool;
  const admitted = await ctx.report.step('admission', () => admitVideo(ctx.db, ctx.ports.clock, ctx.ports.random, rules));
  if (typeof admitted === 'string') return noteRefusal(ctx, admitted);
  await scriptVideo(ctx, admitted.videoId, models);
}

function noteRefusal(ctx: PipelineContext, refusal: AdmissionRefusal): void {
  if (refusal !== 'scripting') ctx.report.note(ADMISSION_REFUSAL_NOTES[refusal]);
}

/** Best effort: the failure is already logged, and Telegram may be what failed. */
async function reportFailure(telegram: TelegramClient, chatId: string, log: Logger, error: unknown): Promise<void> {
  try {
    await telegram.sendMessage({
      chatId,
      text: `<b>run-once</b> · lỗi\n<pre>${escapeHtml(log.redact(describeError(error)).slice(0, 3500))}</pre>`,
    });
  } catch (reportError) {
    log.error('could not send the failure report', reportError);
  }
}
