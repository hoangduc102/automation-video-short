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
  ctx.report.note(`Lỗi: ${ctx.log.redact(error instanceof Error ? error.message : String(error)).slice(0, 300)}`);
}
