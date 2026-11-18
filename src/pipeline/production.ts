import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { transitionVideoState } from '../db/video-state-store.ts';
import { enterReview, getVideo, recordVideoError, scriptOf, setColumns } from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { narrationOf } from '../domain/script.ts';
import type { VideoState } from '../domain/video-states.ts';
import { gate2Caption } from '../gates/messages.ts';
import type { WordBoundary } from '../ports/tts.ts';
import { pendingPaths } from '../storage/paths.ts';
import { escapeHtml } from '../telegram/html.ts';
import type { PipelineContext } from './context.ts';
import { resendUnsentReviews } from './resend.ts';

/** Generous bound for a 1080x1920 render of up to 55 s at concurrency 1 (plan §9). */
const RENDER_TIMEOUT_MS = 20 * 60 * 1000;

export interface Timings {
  durationMs: number;
  wordBoundaries: WordBoundary[];
}

/** The next approved video to produce: TTS first if needed, then render (spec run order). */
export function nextVideoToProduce(ctx: PipelineContext): string | undefined {
  return ctx.db
    .prepare(
      `SELECT id FROM videos WHERE state IN ('SCRIPT_APPROVED', 'TTS_DONE') ORDER BY state_updated_at, id LIMIT 1`,
    )
    .pluck()
    .get() as string | undefined;
}

/**
 * Produces one approved video up to Gate 2: narration, render, encode, then `VIDEO_REVIEW`
 * before the Gate 2 message is sent. A failed stage parks the video (`FAILED_TTS` or
 * `FAILED_RENDER`, ADR-0014).
 *
 * Walking-skeleton version: one attempt per stage, no Elastic Duration Fitting (ticket 10),
 * no music, SFX, loudness, size ceiling or proxy (ticket 11), no RAM/disk check.
 */
export async function produceVideo(ctx: PipelineContext, videoId: string): Promise<void> {
  const { db, ports, report, config } = ctx;
  const paths = pendingPaths(config.dataDir, videoId);
  mkdirSync(paths.dir, { recursive: true });
  report.video(videoId, getVideo(db, videoId).state);

  if (getVideo(db, videoId).state === 'SCRIPT_APPROVED') {
    const ok = await runStage(ctx, videoId, { from: 'SCRIPT_APPROVED', running: 'TTS_RUNNING', done: 'TTS_DONE', failed: 'FAILED_TTS', counter: 'tts_attempts' }, () =>
      report.step('tts', async () => {
        const script = scriptOf(getVideo(db, videoId));
        const result = await ports.tts.synthesize({
          ssml: narrationOf(script).map(escapeHtml).join(' '),
          ratePct: config.tts.ratePct,
          outputPath: paths.narration,
        });
        const timings: Timings = { durationMs: result.durationMs, wordBoundaries: result.wordBoundaries };
        writeFileSync(paths.timings, JSON.stringify(timings));
        setColumns(db, videoId, { tts_provider: result.provider, tts_chars: result.billedChars, duration_ms: result.durationMs });
      }),
    );
    if (!ok) return;
  }

  const ok = await runStage(ctx, videoId, { from: 'TTS_DONE', running: 'RENDERING', done: 'RENDERED', failed: 'FAILED_RENDER', counter: 'render_attempts' }, async () => {
    const script = scriptOf(getVideo(db, videoId));
    const timings = JSON.parse(readFileSync(paths.timings, 'utf8')) as Timings;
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

interface Stage {
  from: VideoState;
  running: VideoState;
  done: VideoState;
  failed: VideoState;
  counter: 'tts_attempts' | 'render_attempts';
}

/** CAS into the running state (counting the attempt), do the work, CAS to done or parked. */
async function runStage(ctx: PipelineContext, videoId: string, stage: Stage, work: () => Promise<void>): Promise<boolean> {
  const { db, ports } = ctx;
  const started = writeTransaction(db, () => {
    if (!transitionVideoState(db, ports.clock, { videoId, from: stage.from, to: stage.running })) return false;
    db.prepare(`UPDATE videos SET ${stage.counter} = ${stage.counter} + 1 WHERE id = ?`).run(videoId);
    return true;
  });
  if (!started) return false;
  ctx.report.video(videoId, stage.running);
  try {
    await work();
  } catch (error) {
    ctx.log.error(`${stage.running} failed for ${videoId}`, error);
    writeTransaction(db, () => {
      if (transitionVideoState(db, ports.clock, { videoId, from: stage.running, to: stage.failed })) {
        recordVideoError(db, ctx.log, videoId, error);
      }
    });
    ctx.report.video(videoId, stage.failed);
    ctx.report.note(`Lỗi: ${ctx.log.redact(error instanceof Error ? error.message : String(error)).slice(0, 300)}`);
    return false;
  }
  if (!transitionVideoState(db, ports.clock, { videoId, from: stage.running, to: stage.done })) {
    throw new Error(`Video ${videoId} left ${stage.running} while it was running`);
  }
  ctx.report.video(videoId, stage.done);
  return true;
}
