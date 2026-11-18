import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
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
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma(`busy_timeout = ${Math.trunc(options.busyTimeoutMs ?? 5000)}`);
  migrate(db);
  return db;
}
