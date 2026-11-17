/** Process exit codes of `run-once` (sysexits.h values where one fits). */
export const ExitCode = {
  OK: 0,
  /** Unexpected error; the stack trace went to the log and, when possible, to Telegram. */
  FAILURE: 1,
  /** Another `run-once` holds the Run Lock (ADR-0008). EX_TEMPFAIL. */
  RUN_LOCK_HELD: 75,
  /** Configuration is missing or invalid; nothing was done. EX_CONFIG. */
  CONFIG_INVALID: 78,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];
