import { transitionVideoState } from '../db/video-state-store.ts';
import { recordVideoError } from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import type { VideoState } from '../domain/video-states.ts';
import type { PipelineContext } from './context.ts';

/** A production stage of ADR-0001: from its start state through its running state. */
export interface Stage {
  from: VideoState;
  running: VideoState;
  done: VideoState;
  failed: VideoState;
  counter: 'tts_attempts' | 'render_attempts';
}

/**
 * CAS into the stage's running state, counting the attempt unless `countAttempt` is false (a
 * retry of the same attempt); false when the CAS lost.
 */
export function enterStage(ctx: PipelineContext, videoId: string, stage: Stage, countAttempt = true): boolean {
  const { db, ports } = ctx;
  const started = writeTransaction(db, () => {
    if (!transitionVideoState(db, ports.clock, { videoId, from: stage.from, to: stage.running })) return false;
    if (countAttempt) db.prepare(`UPDATE videos SET ${stage.counter} = ${stage.counter} + 1 WHERE id = ?`).run(videoId);
    return true;
  });
  if (started) ctx.report.video(videoId, stage.running);
  return started;
}

/** Parks the video in the stage's Parked Failure (ADR-0014), recording why. */
export function parkStage(ctx: PipelineContext, videoId: string, stage: Stage, error: unknown): void {
  const { db, ports } = ctx;
  ctx.log.error(`${stage.running} failed for ${videoId}`, error);
  writeTransaction(db, () => {
    if (transitionVideoState(db, ports.clock, { videoId, from: stage.running, to: stage.failed })) {
      recordVideoError(db, ctx.log, videoId, error);
    }
  });
  ctx.report.video(videoId, stage.failed);
  ctx.report.note(`Lỗi: ${errorReason(ctx, error)}`);
}

/**
 * Puts a running video back to the stage's start state so the next run tries again, with
 * `state_log.note` `<notePrefix>: <reason>` and the error recorded, in one transaction.
 * Returns the redacted reason, or null when the CAS lost.
 */
export function rollBackStage(ctx: PipelineContext, videoId: string, stage: Stage, notePrefix: string, error: unknown): string | null {
  const { db, ports } = ctx;
  const reason = errorReason(ctx, error);
  const rolledBack = writeTransaction(db, () => {
    const note = `${notePrefix}: ${reason}`;
    if (!transitionVideoState(db, ports.clock, { videoId, from: stage.running, to: stage.from, note })) return false;
    recordVideoError(db, ctx.log, videoId, error);
    return true;
  });
  if (!rolledBack) return null;
  ctx.report.video(videoId, stage.from);
  return reason;
}

/** An error's message, redacted and short enough for a run report or a state_log note. */
function errorReason(ctx: PipelineContext, error: unknown): string {
  return ctx.log.redact(error instanceof Error ? error.message : String(error)).slice(0, 300);
}
