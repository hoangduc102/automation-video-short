import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../src/db/database.ts';
import { IllegalTransitionError, transitionVideoState } from '../src/db/video-state-store.ts';
import type { VideoState } from '../src/domain/video-states.ts';
import { FakeClock } from './fakes/fake-clock.ts';

/**
 * Holds `BEGIN IMMEDIATE` on `file` from a worker thread for `ms`, standing in for the other
 * process (approver or pipeline). A thread is needed because the SQLite busy wait blocks this one.
 */
async function holdWriteLock(file: string, ms: number): Promise<{ finished: Promise<void> }> {
  const worker = new Worker(
    `const { workerData, parentPort } = require('node:worker_threads');
     const Database = require(workerData.modulePath);
     const db = new Database(workerData.file);
     db.exec('BEGIN IMMEDIATE');
     parentPort.postMessage('locked');
     Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.ms);
     db.exec('COMMIT');
     db.close();`,
    { eval: true, workerData: { file, ms, modulePath: createRequire(import.meta.url).resolve('better-sqlite3') } },
  );
  const finished = new Promise<void>((resolve, reject) => {
    worker.once('error', reject);
    worker.once('exit', () => resolve());
  });
  await new Promise<void>((resolve, reject) => {
    worker.once('message', () => resolve());
    worker.once('error', reject);
  });
  return { finished };
}

/** Every edge of docs/plan-v3.md §10.1, ADR-0001, ADR-0014 and ADR-0015, written out by hand. */
const EXPECTED_EDGES: [VideoState, VideoState][] = [
  // Forward path
  ['CREATED', 'BRIEF_READY'],
  ['BRIEF_READY', 'SCRIPT_DRAFTED'],
  ['SCRIPT_DRAFTED', 'SCRIPT_VERIFIED'],
  ['SCRIPT_VERIFIED', 'SCRIPT_REVIEW'],
  ['SCRIPT_REVIEW', 'SCRIPT_APPROVED'],
  ['SCRIPT_APPROVED', 'TTS_RUNNING'],
  ['TTS_RUNNING', 'TTS_DONE'],
  ['TTS_DONE', 'RENDERING'],
  ['RENDERING', 'RENDERED'],
  ['RENDERED', 'VIDEO_REVIEW'],
  ['VIDEO_REVIEW', 'APPROVED'],
  ['APPROVED', 'UPLOADING'],
  ['UPLOADING', 'PUBLISHED'],
  // Pre-Gate-1 failures and Orphaned Runs are terminal FAILED_LLM (ADR-0001, ADR-0014)
  ['CREATED', 'FAILED_LLM'],
  ['BRIEF_READY', 'FAILED_LLM'],
  ['SCRIPT_DRAFTED', 'FAILED_LLM'],
  ['SCRIPT_VERIFIED', 'FAILED_LLM'],
  // Gate decisions and review expiry
  ['SCRIPT_REVIEW', 'SCRIPT_REJECTED'],
  ['SCRIPT_REVIEW', 'EXPIRED'],
  ['VIDEO_REVIEW', 'VIDEO_REJECTED'],
  ['VIDEO_REVIEW', 'EXPIRED'],
  // Return paths to Gate 1
  ['TTS_DONE', 'SCRIPT_REVIEW'],
  ['VIDEO_REVIEW', 'SCRIPT_REVIEW'],
  // Startup recovery of interrupted stages (ADR-0001)
  ['TTS_RUNNING', 'SCRIPT_APPROVED'],
  ['RENDERING', 'TTS_DONE'],
  // Entering Parked Failures
  ['TTS_RUNNING', 'FAILED_TTS'],
  ['RENDERING', 'FAILED_RENDER'],
  ['UPLOADING', 'FAILED_AUTH'],
  ['UPLOADING', 'FAILED_UPLOAD'],
  // Parked Failure: Retry, Discard, TTL expiry (ADR-0014)
  ['FAILED_TTS', 'SCRIPT_APPROVED'],
  ['FAILED_RENDER', 'TTS_DONE'],
  ['FAILED_AUTH', 'APPROVED'],
  ['FAILED_UPLOAD', 'APPROVED'],
  ['FAILED_TTS', 'ABANDONED'],
  ['FAILED_RENDER', 'ABANDONED'],
  ['FAILED_AUTH', 'ABANDONED'],
  ['FAILED_UPLOAD', 'ABANDONED'],
  ['FAILED_TTS', 'EXPIRED'],
  ['FAILED_RENDER', 'EXPIRED'],
  ['FAILED_AUTH', 'EXPIRED'],
  ['FAILED_UPLOAD', 'EXPIRED'],
];

describe('transitionVideoState', () => {
  let dir: string;
  let db: Db;
  const clock = new FakeClock('2026-11-18T05:00:00.000Z');

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'shorts-states-'));
    db = openDatabase(join(dir, 'system.db'));
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function insertVideo(id: string, state: VideoState): void {
    db.prepare(
      `INSERT INTO videos (id, state, state_updated_at, block_no, target_seconds, created_at)
       VALUES (?, ?, '2026-11-18T00:00:00.000Z', 1, 35, '2026-11-18T00:00:00.000Z')`,
    ).run(id, state);
  }

  describe('while another connection holds the write lock', () => {
    const SHORT_BUSY_TIMEOUT_MS = 50;

    beforeEach(() => {
      db.close();
      db = openDatabase(join(dir, 'system.db'), { busyTimeoutMs: SHORT_BUSY_TIMEOUT_MS });
      insertVideo('0123456789ab', 'SCRIPT_REVIEW');
    });

    it('retries past busy_timeout and wins once the writer commits', async () => {
      const writer = await holdWriteLock(join(dir, 'system.db'), 300);

      const won = transitionVideoState(db, clock, { videoId: '0123456789ab', from: 'SCRIPT_REVIEW', to: 'SCRIPT_APPROVED' });

      await writer.finished;
      expect(won).toBe(true);
      expect(stateOf('0123456789ab')).toMatchObject({ state: 'SCRIPT_APPROVED' });
    });

    it('gives up with SQLITE_BUSY after a bounded number of retries', async () => {
      const writer = await holdWriteLock(join(dir, 'system.db'), 4000);
      const started = Date.now();

      let thrown: unknown;
      try {
        transitionVideoState(db, clock, { videoId: '0123456789ab', from: 'SCRIPT_REVIEW', to: 'SCRIPT_APPROVED' });
      } catch (error) {
        thrown = error;
      }
      const elapsed = Date.now() - started;

      await writer.finished;
      expect((thrown as { code?: string } | undefined)?.code).toBe('SQLITE_BUSY');
      expect(elapsed).toBeGreaterThan(3 * SHORT_BUSY_TIMEOUT_MS);
      expect(elapsed).toBeLessThan(4000);
      expect(stateOf('0123456789ab')).toMatchObject({ state: 'SCRIPT_REVIEW' });
      expect(logOf('0123456789ab')).toEqual([]);
    });
  });

  const stateOf = (id: string) => db.prepare(`SELECT state, state_updated_at FROM videos WHERE id = ?`).get(id);
  const logOf = (id: string) =>
    db.prepare(`SELECT from_state, to_state, at, note FROM state_log WHERE video_id = ? ORDER BY id`).all(id);

  /** Tries one edge on a fresh video; 'illegal' when the table refuses it. */
  function tryEdge(index: number, from: VideoState, to: VideoState): 'moved' | 'illegal' {
    const id = `edge${String(index).padStart(8, '0')}`;
    insertVideo(id, from);
    try {
      return transitionVideoState(db, clock, { videoId: id, from, to }) ? 'moved' : 'illegal';
    } catch (error) {
      if (error instanceof IllegalTransitionError) return 'illegal';
      throw error;
    }
  }

  const ALL_STATES = [...new Set(EXPECTED_EDGES.flat())];
  const TERMINAL_STATES: VideoState[] = [
    'PUBLISHED',
    'SCRIPT_REJECTED',
    'VIDEO_REJECTED',
    'EXPIRED',
    'ABANDONED',
    'FAILED_LLM',
  ];

  it('accepts exactly the edges of the plan and ADRs, and refuses every other pair', () => {
    let index = 0;
    const moved: string[] = [];
    for (const from of ALL_STATES) {
      for (const to of ALL_STATES) {
        if (tryEdge(index++, from, to) === 'moved') moved.push(`${from} → ${to}`);
      }
    }
    // 14 on the forward path, 4 Parked Failures, 5 other Terminal States.
    expect(ALL_STATES).toHaveLength(23);
    expect(moved.sort()).toEqual(EXPECTED_EDGES.map(([from, to]) => `${from} → ${to}`).sort());
  });

  it.each(TERMINAL_STATES)('never moves a video out of the Terminal State %s', (terminal) => {
    ALL_STATES.forEach((to, index) => expect(tryEdge(index, terminal, to)).toBe('illegal'));
  });

  it('moves the video by compare-and-swap and appends to state_log', () => {
    insertVideo('0123456789ab', 'SCRIPT_REVIEW');

    const won = transitionVideoState(db, clock, {
      videoId: '0123456789ab',
      from: 'SCRIPT_REVIEW',
      to: 'SCRIPT_APPROVED',
      note: 'gate1 approve',
    });

    expect(won).toBe(true);
    expect(stateOf('0123456789ab')).toEqual({ state: 'SCRIPT_APPROVED', state_updated_at: '2026-11-18T05:00:00.000Z' });
    expect(logOf('0123456789ab')).toEqual([
      { from_state: 'SCRIPT_REVIEW', to_state: 'SCRIPT_APPROVED', at: '2026-11-18T05:00:00.000Z', note: 'gate1 approve' },
    ]);
  });

  it('is a no-op when another actor already moved the video (lost CAS)', () => {
    insertVideo('0123456789ab', 'SCRIPT_REVIEW');
    const first = transitionVideoState(db, clock, { videoId: '0123456789ab', from: 'SCRIPT_REVIEW', to: 'SCRIPT_APPROVED' });

    // A double press of Approve, or the expiry sweep racing the operator.
    const second = transitionVideoState(db, clock, { videoId: '0123456789ab', from: 'SCRIPT_REVIEW', to: 'EXPIRED' });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(stateOf('0123456789ab')).toMatchObject({ state: 'SCRIPT_APPROVED' });
    expect(logOf('0123456789ab')).toHaveLength(1);
  });

  it('returns false for an unknown video', () => {
    expect(transitionVideoState(db, clock, { videoId: 'zzzzzzzzzzzz', from: 'CREATED', to: 'BRIEF_READY' })).toBe(false);
  });

  it('refuses an edge that is not in the table and leaves the database untouched', () => {
    insertVideo('0123456789ab', 'SCRIPT_REVIEW');

    expect(() =>
      transitionVideoState(db, clock, { videoId: '0123456789ab', from: 'SCRIPT_REVIEW', to: 'PUBLISHED' }),
    ).toThrow(IllegalTransitionError);
    expect(stateOf('0123456789ab')).toMatchObject({ state: 'SCRIPT_REVIEW' });
    expect(logOf('0123456789ab')).toEqual([]);
  });

  it('rolls the state change back with the caller transaction', () => {
    insertVideo('0123456789ab', 'TTS_RUNNING');

    expect(() =>
      db.transaction(() => {
        transitionVideoState(db, clock, { videoId: '0123456789ab', from: 'TTS_RUNNING', to: 'SCRIPT_APPROVED' });
        throw new Error('crash after the CAS');
      })(),
    ).toThrow('crash after the CAS');

    expect(stateOf('0123456789ab')).toMatchObject({ state: 'TTS_RUNNING' });
    expect(logOf('0123456789ab')).toEqual([]);
  });
});
