import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { transitionVideoState } from '../db/video-state-store.ts';
import { enterReview, getVideo, scriptOf, setColumns } from '../db/videos.ts';
import { gate2Caption } from '../gates/messages.ts';
import { pendingPaths } from '../storage/paths.ts';
import type { PipelineContext } from './context.ts';
import { HELD_FOR_DURATION, runNarrationStage, type NarrationTimings } from './narration.ts';
import { resendUnsentReviews } from './resend.ts';
import { enterStage, parkStage, type Stage } from './stage.ts';

/** Generous bound for a 1080x1920 render of up to 55 s at concurrency 1 (plan §9). */
const RENDER_TIMEOUT_MS = 20 * 60 * 1000;

/**
 * The next approved video to produce: TTS first if needed, then render (spec run order). A
 * video held at TTS_DONE for its duration waits for the operator, never for the renderer.
 */
export function nextVideoToProduce(ctx: PipelineContext): string | undefined {
  return ctx.db
    .prepare(
      `SELECT id FROM videos WHERE state = 'SCRIPT_APPROVED' OR (state = 'TTS_DONE' AND NOT ${HELD_FOR_DURATION})
       ORDER BY state_updated_at, id LIMIT 1`,
    )
    .pluck()
    .get() as string | undefined;
}

/**
 * Produces one approved video up to Gate 2: narration, render, encode, then `VIDEO_REVIEW`
 * before the Gate 2 message is sent. A failed stage parks the video (`FAILED_TTS` or
 * `FAILED_RENDER`, ADR-0014).
 *
 * A narration still outside its bucket's window after Elastic Duration Fitting stops at
 * TTS_DONE (ADR-0001 §1). Not yet: music, SFX, loudness, size ceiling or proxy (ticket 11),
 * the RAM/disk check, render retries.
 */
export async function produceVideo(ctx: PipelineContext, videoId: string): Promise<void> {
  const { db, ports, report, config } = ctx;
  const paths = pendingPaths(config.dataDir, videoId);
  mkdirSync(paths.dir, { recursive: true });
  report.video(videoId, getVideo(db, videoId).state);

  if (getVideo(db, videoId).state === 'SCRIPT_APPROVED') {
    if (!(await runNarrationStage(ctx, videoId))) return;
  }

  const ok = await runStage(ctx, videoId, { from: 'TTS_DONE', running: 'RENDERING', done: 'RENDERED', failed: 'FAILED_RENDER', counter: 'render_attempts' }, async () => {
    const script = scriptOf(getVideo(db, videoId));
    const timings = JSON.parse(readFileSync(paths.timings, 'utf8')) as NarrationTimings;
    const rendered = await report.step('render', () =>
      ports.renderer.render({
        videoId,
        script,
        timings,
        audioPath: paths.narration,
        outputPath: paths.render,
        timeoutMs: RENDER_TIMEOUT_MS,
      }),
    );
    await report.step('encode', () =>
      ports.encoder.encode({
        videoPath: rendered.outputPath,
        audioPath: paths.narration,
        outputPath: paths.final,
        maxrateKbps: config.ops.videoMaxrateKbps,
      }),
    );
    const media = await ports.mediaProbe.probe(paths.final);
    setColumns(db, videoId, {
      render_seconds: Math.round(rendered.renderSeconds),
      duration_ms: media.durationMs,
      file_bytes: media.sizeBytes,
    });
  });
  if (!ok) return;

  const nonce = enterReview(db, ports.clock, ports.random, { videoId, from: 'RENDERED', to: 'VIDEO_REVIEW' });
  if (nonce === null) throw new Error(`Video ${videoId} left RENDERED before Gate 2`);
  report.video(videoId, 'VIDEO_REVIEW');
  await report.step('gate2', () => sendGate2(ctx, videoId, nonce, paths.final));
}

/**
 * Resends every Gate 2 video whose message ID was never saved (the upload to Telegram
 * failed), with a fresh nonce, from the file already in `pending/`. Mirrors the Gate 1
 * resend of ADR-0001 so a rendered video is never stranded in VIDEO_REVIEW.
 */
export function resendUnsentGate2(ctx: PipelineContext): Promise<void> {
  const finalOf = (videoId: string) => pendingPaths(ctx.config.dataDir, videoId).final;
  return resendUnsentReviews(ctx, {
    state: 'VIDEO_REVIEW',
    step: 'gate2 resend',
    send: (videoId, nonce) => sendGate2(ctx, videoId, nonce, finalOf(videoId)),
    // Without the rendered file there is nothing to review; the expiry sweep (ticket 18) ends it.
    blocker: (videoId) => (existsSync(finalOf(videoId)) ? null : 'thiếu final.mp4 trong pending/'),
  });
}

async function sendGate2(ctx: PipelineContext, videoId: string, nonce: string, filePath: string): Promise<void> {
  const video = getVideo(ctx.db, videoId);
  const message = gate2Caption({
    videoId,
    script: scriptOf(video),
    containsSyntheticMedia: ctx.config.youtube.syntheticMediaFlag,
    ttsProvider: video.tts_provider ?? 'unknown',
    durationMs: video.duration_ms ?? 0,
    nonce,
  });
  try {
    const sent = await ctx.ports.telegram.sendVideo({
      chatId: ctx.config.telegram.chatId,
      filePath,
      caption: message.caption,
      replyMarkup: message.replyMarkup,
    });
    ctx.db
      .prepare(`UPDATE videos SET tg_message_id = ? WHERE id = ? AND callback_nonce = ?`)
      .run(sent.messageId, videoId, nonce);
  } catch (error) {
    ctx.log.error(`gate2 message for ${videoId} was not sent`, error);
    ctx.report.note(`Tin duyệt video của ${videoId} chưa gửi được`);
  }
}

/** CAS into the running state (counting the attempt), do the work, CAS to done or parked. */
async function runStage(ctx: PipelineContext, videoId: string, stage: Stage, work: () => Promise<void>): Promise<boolean> {
  if (!enterStage(ctx, videoId, stage)) return false;
  try {
    await work();
  } catch (error) {
    parkStage(ctx, videoId, stage, error);
    return false;
  }
  if (!transitionVideoState(ctx.db, ctx.ports.clock, { videoId, from: stage.running, to: stage.done })) {
    throw new Error(`Video ${videoId} left ${stage.running} while it was running`);
  }
  ctx.report.video(videoId, stage.done);
  return true;
}
