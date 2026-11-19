import { ConfigError } from '../config/config.ts';
import type { Logger } from '../logging/logger.ts';

/** Process exit codes of `run-once` and `approver` (sysexits.h values where one fits). */
export const ExitCode = {
  OK: 0,
  /** Unexpected error; the stack trace went to the log and, when possible, to Telegram. */
  FAILURE: 1,
  /** The command line is wrong, e.g. `topics refresh` with an unknown slug. EX_USAGE. */
  USAGE: 64,
  /** `topics sync` / `topics refresh`: the Topic bank is invalid or a source is broken. EX_DATAERR. */
  TOPICS_INVALID: 65,
  /** Another `run-once` holds the Run Lock (ADR-0008). EX_TEMPFAIL. */
  RUN_LOCK_HELD: 75,
  /** Configuration is missing or invalid; nothing was done. EX_CONFIG. */
  CONFIG_INVALID: 78,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

/** Logs a configuration error and maps it to CONFIG_INVALID; any other error is rethrown. */
export function exitOnConfigError(log: Logger, error: unknown): typeof ExitCode.CONFIG_INVALID {
  if (!(error instanceof ConfigError)) throw error;
  log.error(error.message);
  return ExitCode.CONFIG_INVALID;
}
