import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { migrate } from './migrations.ts';

export type Db = Database.Database;

export interface OpenDatabaseOptions {
  /** How long SQLite waits for another connection's lock before SQLITE_BUSY (ADR-0008: 5000). */
  busyTimeoutMs?: number;
}

/**
 * Opens the shared SQLite database with the connection settings both processes need
 * (WAL, foreign keys, busy_timeout; ADR-0008) and brings the schema up to date.
 */
export function openDatabase(file: string, options: OpenDatabaseOptions = {}): Db {
  mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma(`busy_timeout = ${Math.trunc(options.busyTimeoutMs ?? 5000)}`);
    migrate(db);
    return db;
  } catch (error) {
    // Never leak the handle: on Windows an open handle keeps the file locked.
    db.close();
    throw error;
  }
}

/** The shared database file both processes open, derived from DATA_DIR (ADR-0008). */
export function databaseFile(dataDir: string): string {
  return join(dataDir, 'system.db');
}
