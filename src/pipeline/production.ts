import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename } from 'node:path';
import { musicFor } from '../assets/audio-library.ts';
import type { Db } from '../db/database.ts';
import { transitionVideoState } from '../db/video-state-store.ts';
import { enterReview, getVideo, recordSentMessage, recordVideoError, scriptOf, setColumns } from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { gate2Caption } from '../gates/messages.ts';
import type { MixRequest } from '../ports/media.ts';
import { buildRenderPlan } from '../render/render-plan.ts';
import { pendingPaths } from '../storage/paths.ts';
import type { PipelineContext } from './context.ts';
import { HELD_FOR_DURATION, runNarrationStage, type NarrationTimings } from './narration.ts';
import { resendUnsentReviews } from './resend.ts';
import { enterStage, parkStage, type Stage } from './stage.ts';

const RENDER_STAGE: Stage = { from: 'TTS_DONE', running: 'RENDERING', done: 'RENDERED', failed: 'FAILED_RENDER', counter: 'render_attempts' };
/** Render attempts before a failure parks the video (ADR-0001: `render_attempts`, max 2). */
const MAX_RENDER_ATTEMPTS = 2;
/** `state_log.note` prefix of a RENDERING → TTS_DONE rollback the next run retries. */
const RETRY_NOTE = 'render retry';
/** Generous bound for a 1080x1920 render of up to 55 s at concurrency 1 (plan §9). */
const RENDER_TIMEOUT_MS = 20 * 60 * 1000;
/** Megabytes as Telegram counts them, the conservative reading of its 50 MB limit. */
const MB = 1_000_000;
/** A final file above this is re-encoded at a lower maxrate (plan §8). */
const FILE_CEILING_BYTES = 45 * MB;
const MAX_REENCODES = 2;
/** Re-encode target below the ceiling, since x264's maxrate is not exact. */
const REENCODE_MARGIN = 0.9;
/** The Telegram preview of a 1080x1920 original that is too large to send: 540x960. */
const PROXY_WIDTH = 540;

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
 * Produces one approved video up to Gate 2: narration, then the render stage, then
 * `VIDEO_REVIEW` before the Gate 2 message is sent. A failed TTS stage parks the video
 * (`FAILED_TTS`, ADR-0014); a narration still outside its bucket's window stops at TTS_DONE
 * (ADR-0001 §1).
 *
 * The render stage starts only while free RAM and free disk are above MIN_FREE_RAM_MB and
 * MIN_FREE_DISK_GB; otherwise the video waits at TTS_DONE and the run report says why. A
 * failed attempt returns to TTS_DONE for the next run; the second failed attempt parks the
 * video in FAILED_RENDER.
 */
export async function produceVideo(ctx: PipelineContext, videoId: string): Promise<void> {
  const { db, ports, report, config } = ctx;
  const paths = pendingPaths(config.dataDir, videoId);
  mkdirSync(paths.dir, { recursive: true });
  report.video(videoId, getVideo(db, videoId).state);

  if (getVideo(db, videoId).state === 'SCRIPT_APPROVED') {
    if (!(await runNarrationStage(ctx, videoId))) return;
  }

  const shortage = resourceShortage(ctx);
  if (shortage !== null) {
    ctx.log.warn(`render of ${videoId} skipped: ${shortage}`);
    report.note(`⚠️ Bỏ qua render: ${shortage}; lượt sau thử lại`);
    return;
  }
  if (!enterStage(ctx, videoId, RENDER_STAGE)) return;
  try {
    await renderVideo(ctx, videoId);
  } catch (error) {
    if (!retryNextRun(ctx, videoId, error)) parkStage(ctx, videoId, RENDER_STAGE, error);
    return;
  }
  if (!transitionVideoState(db, ports.clock, { videoId, from: 'RENDERING', to: 'RENDERED' })) {
    throw new Error(`Video ${videoId} left RENDERING while it was running`);
  }
  report.video(videoId, 'RENDERED');

  const nonce = enterReview(db, ports.clock, ports.random, { videoId, from: 'RENDERED', to: 'VIDEO_REVIEW' });
  if (nonce === null) throw new Error(`Video ${videoId} left RENDERED before Gate 2`);
  report.video(videoId, 'VIDEO_REVIEW');
  await report.step('gate2', () => sendGate2(ctx, videoId, nonce));
}

/** Why the machine cannot render now, or null when free RAM and disk are enough (plan §9). */
function resourceShortage(ctx: PipelineContext): string | null {
  const { systemProbe } = ctx.ports;
  const { minFreeRamMb, minFreeDiskGb } = ctx.config.ops;
  const freeRamMb = systemProbe.freeMemoryMb();
  if (freeRamMb < minFreeRamMb) return `RAM trống ${freeRamMb} MB, dưới MIN_FREE_RAM_MB=${minFreeRamMb}`;
  const freeDiskGb = systemProbe.freeDiskGb(ctx.config.dataDir);
  if (freeDiskGb < minFreeDiskGb) return `đĩa trống ${freeDiskGb.toFixed(1)} GB, dưới MIN_FREE_DISK_GB=${minFreeDiskGb}`;
  return null;
}

/**
 * After a failed attempt that is not the last, puts the video back to TTS_DONE so the next
 * run renders it again. Returns false when the attempts are used up.
 */
function retryNextRun(ctx: PipelineContext, videoId: string, error: unknown): boolean {
  const { db, ports } = ctx;
  const attempts = getVideo(db, videoId).render_attempts;
  if (attempts >= MAX_RENDER_ATTEMPTS) return false;
  const reason = ctx.log.redact(error instanceof Error ? error.message : String(error)).slice(0, 300);
  const rolledBack = writeTransaction(db, () => {
    const note = `${RETRY_NOTE}: ${reason}`;
    if (!transitionVideoState(db, ports.clock, { videoId, from: 'RENDERING', to: 'TTS_DONE', note })) return false;
    recordVideoError(db, ctx.log, videoId, error);
    return true;
  });
  if (!rolledBack) return false;
  ctx.log.error(`render attempt ${attempts} of ${videoId} failed; the next run retries`, error);
  ctx.report.video(videoId, 'TTS_DONE');
  ctx.report.note(`Render lỗi (${reason}); lượt sau thử lại (lần ${attempts + 1}/${MAX_RENDER_ATTEMPTS})`);
  return true;
}

/**
 * Renders the Render Plan without sound, mixes narration, ducked music and transition SFX
 * with two-pass loudness normalization, and encodes the two. A file above 45 MB is
 * re-encoded at a proportionally lower maxrate, at most twice; a file above TELEGRAM_MAX_MB
 * gets a 540p proxy for Gate 2. YouTube always receives final.mp4 (plan §8).
 */
async function renderVideo(ctx: PipelineContext, videoId: string): Promise<void> {
  const { db, ports, report, config } = ctx;
  const paths = pendingPaths(config.dataDir, videoId);
  const video = getVideo(db, videoId);
  const timings = JSON.parse(readFileSync(paths.timings, 'utf8')) as NarrationTimings;
  const plan = buildRenderPlan({ script: scriptOf(video), category: topicCategory(db, video.topic_id), timings });
  const rendered = await report.step('render', () =>
    ports.renderer.render({ videoId, plan, outputPath: paths.render, timeoutMs: RENDER_TIMEOUT_MS }),
  );
  const music = musicFor(ctx.audio, videoId);
  ctx.log.info(`video ${videoId} uses the music ${music.file}`);
  await report.step('mix', () =>
    ports.encoder.mixAudio({
      narrationPath: paths.narration,
      musicPath: music.path,
      sfx: transitionSfx(ctx, timings),
      outputPath: paths.mix,
    }),
  );

  const encode = async (step: string, maxrateKbps: number) => {
    await report.step(step, () =>
      ports.encoder.encode({ videoPath: rendered.outputPath, audioPath: paths.mix, outputPath: paths.final, maxrateKbps }),
    );
    return ports.mediaProbe.probe(paths.final);
  };
  let maxrateKbps = config.ops.videoMaxrateKbps;
  let media = await encode('encode', maxrateKbps);
  for (let reencode = 0; media.sizeBytes > FILE_CEILING_BYTES && reencode < MAX_REENCODES; reencode++) {
    maxrateKbps = Math.floor(maxrateKbps * (FILE_CEILING_BYTES / media.sizeBytes) * REENCODE_MARGIN);
    media = await encode('re-encode', maxrateKbps);
  }
  if (media.sizeBytes > FILE_CEILING_BYTES) {
    report.note(`⚠️ final.mp4 vẫn ${megabytes(media.sizeBytes)} MB sau ${MAX_REENCODES} lần mã hóa lại (trần 45 MB)`);
  }

  // A proxy left by an earlier render of this video must never stand in for this one.
  rmSync(paths.proxy, { force: true });
  if (media.sizeBytes > config.ops.telegramMaxMb * MB) {
    await report.step('proxy', () => ports.encoder.makeProxy({ sourcePath: paths.final, outputPath: paths.proxy, width: PROXY_WIDTH }));
  }
  setColumns(db, videoId, {
    render_seconds: Math.round(rendered.renderSeconds),
    duration_ms: media.durationMs,
    file_bytes: media.sizeBytes,
  });
}

/**
 * Resends every Gate 2 video whose message ID was never saved (the upload to Telegram
 * failed), with a fresh nonce, from the file already in `pending/`. Mirrors the Gate 1
 * resend of ADR-0001 so a rendered video is never stranded in VIDEO_REVIEW.
 */
export function resendUnsentGate2(ctx: PipelineContext): Promise<void> {
  return resendUnsentReviews(ctx, {
    state: 'VIDEO_REVIEW',
    step: 'gate2 resend',
    send: (videoId, nonce) => sendGate2(ctx, videoId, nonce),
    // Without the rendered file there is nothing to review; the expiry sweep (ticket 18) ends it.
    blocker: (videoId) => {
      const { filePath } = gate2File(ctx, videoId);
      return existsSync(filePath) ? null : `thiếu ${basename(filePath)} trong pending/`;
    },
  });
}

/** The file Gate 2 shows: the original, or its 540p proxy when the original exceeds TELEGRAM_MAX_MB. */
function gate2File(ctx: PipelineContext, videoId: string): { filePath: string; proxy: boolean } {
  const paths = pendingPaths(ctx.config.dataDir, videoId);
  const bytes = getVideo(ctx.db, videoId).file_bytes ?? 0;
  const proxy = bytes > ctx.config.ops.telegramMaxMb * MB;
  return { filePath: proxy ? paths.proxy : paths.final, proxy };
}

async function sendGate2(ctx: PipelineContext, videoId: string, nonce: string): Promise<void> {
  const video = getVideo(ctx.db, videoId);
  const { filePath, proxy } = gate2File(ctx, videoId);
  const message = gate2Caption({
    videoId,
    script: scriptOf(video),
    containsSyntheticMedia: ctx.config.youtube.syntheticMediaFlag,
    ttsProvider: video.tts_provider ?? 'unknown',
    durationMs: video.duration_ms ?? 0,
    ...(proxy ? { proxyOfMb: megabytes(video.file_bytes ?? 0) } : {}),
    nonce,
  });
  try {
    const sent = await ctx.ports.telegram.sendVideo({
      chatId: ctx.config.telegram.chatId,
      filePath,
      caption: message.caption,
      replyMarkup: message.replyMarkup,
    });
    recordSentMessage(ctx.db, videoId, nonce, sent.messageId);
  } catch (error) {
    ctx.log.error(`gate2 message for ${videoId} was not sent`, error);
    ctx.report.note(`Tin duyệt video của ${videoId} chưa gửi được`);
  }
}

function topicCategory(db: Db, topicId: number): string {
  const category = db.prepare(`SELECT category FROM topics WHERE id = ?`).pluck().get(topicId) as string | undefined;
  if (category === undefined) throw new Error(`Topic ${topicId} not found`);
  return category;
}

/** A whoosh at the start of every scene after the hook (plan §8), cycling through the whooshes. */
function transitionSfx(ctx: PipelineContext, timings: NarrationTimings): MixRequest['sfx'] {
  const { whoosh } = ctx.audio;
  return timings.segments.slice(1).map((segment, index) => ({ atMs: segment.startMs, path: whoosh[index % whoosh.length]!.path }));
}

function megabytes(bytes: number): string {
  return (bytes / MB).toFixed(1);
}
