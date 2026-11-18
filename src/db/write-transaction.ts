import Database from 'better-sqlite3';

/** Waits before each retry of a write that still hit SQLITE_BUSY after busy_timeout. */
const BUSY_RETRY_DELAYS_MS = [150, 300, 600] as const;

/**
 * Runs `work` in a `BEGIN IMMEDIATE` transaction, so the write lock is taken up front and
 * busy_timeout applies. When the other process still holds the lock after busy_timeout, the
 * whole transaction is retried a bounded number of times (ADR-0008), then SQLITE_BUSY is
 * rethrown. `work` must only touch the database: it is rolled back and re-run on a retry.
 *
 * Inside a caller's transaction it runs as a savepoint without retrying; the outermost
 * transaction owns the lock and the retry.
 */
export function writeTransaction<T>(db: Database.Database, work: () => T): T {
  const transaction = db.transaction(work);
  if (db.inTransaction) return transaction();
  for (let attempt = 0; ; attempt++) {
    try {
      return transaction.immediate();
    } catch (error) {
      const delay = BUSY_RETRY_DELAYS_MS[attempt];
      if (!isBusy(error) || delay === undefined) throw error;
      sleepSync(delay);
    }
  }
}

function isBusy(error: unknown): boolean {
  return error instanceof Database.SqliteError && error.code.startsWith('SQLITE_BUSY');
}

/** better-sqlite3 is synchronous, so the retry waits synchronously too. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
