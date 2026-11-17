import { join } from 'node:path';
import { ConfigError, loadApproverConfig } from '../config/config.ts';
import type { Env } from '../config/env-reader.ts';
import { openDatabase } from '../db/database.ts';
import { createLogger, secretsFromEnv, type LogSink } from '../logging/logger.ts';
import { ExitCode } from '../pipeline/exit-codes.ts';
import type { Clock } from '../ports/clock.ts';

export interface ApproverDeps {
  env: Env;
  ports: { clock: Clock };
  logSink: LogSink;
  /** Aborted on Ctrl+C or when Task Scheduler stops the task. */
  signal: AbortSignal;
}

/**
 * The long-running `approver` process. For now it validates configuration, migrates the
 * database and idles until stopped; Telegram long polling and `handleUpdate` arrive in ticket 02.
 */
export async function runApprover(deps: ApproverDeps): Promise<ExitCode> {
  const log = createLogger({ sink: deps.logSink, clock: deps.ports.clock, secrets: secretsFromEnv(deps.env) });
  let dataDir: string;
  try {
    dataDir = loadApproverConfig(deps.env).dataDir;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    log.error(error.message);
    return ExitCode.CONFIG_INVALID;
  }
  const db = openDatabase(join(dataDir, 'system.db'));
  try {
    log.info('approver started (idle until Telegram handling lands)');
    await new Promise<void>((resolve) => {
      if (deps.signal.aborted) return resolve();
      // A pending promise alone does not keep Node running; this timer does until stopped.
      const keepAlive = setInterval(() => {}, 60_000);
      deps.signal.addEventListener(
        'abort',
        () => {
          clearInterval(keepAlive);
          resolve();
        },
        { once: true },
      );
    });
    log.info('approver stopped');
    return ExitCode.OK;
  } finally {
    db.close();
  }
}
