import { writeFileSync } from 'node:fs';
import { transitionVideoState } from '../db/video-state-store.ts';
import { getVideo, recordVideoError, rotateNonce, scriptOf, setColumns } from '../db/videos.ts';
import { addUsage } from '../db/usage-counters.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { durationWindow } from '../domain/duration-bucket.ts';
import { fitNarration, isInsideWindow, type FitSettings } from '../domain/duration-fitting.ts';
import { narrationOf } from '../domain/script.ts';
import { durationAlertMessage } from '../gates/messages.ts';
import { TtsError, type TtsRequest, type TtsResult, type WordBoundary } from '../ports/tts.ts';
import { pendingPaths } from '../storage/paths.ts';
import type { PipelineContext } from './context.ts';
import { enterStage, parkStage, type Stage } from './stage.ts';

const TTS_STAGE: Stage = { from: 'SCRIPT_APPROVED', running: 'TTS_RUNNING', done: 'TTS_DONE', failed: 'FAILED_TTS', counter: 'tts_attempts' };

/** Calls per synthesis inside one run when Azure fails transiently, and the waits between them. */
const CALLS_PER_RUN = 3;
const BACKOFF_BASE_MS = 2_000;
/** A transient Azure outage is retried across runs this long before the video is parked (plan §8). */
const RETRY_WINDOW_MS = 6 * 60 * 60 * 1000;
/** Neural characters the Azure Free (F0) tier gives each month (docs/research/azure-speech-f0.md). */
const AZURE_MONTHLY_FREE_CHARS = 500_000;
/** Share of the monthly allowance at which the operator is warned (plan §8). */
const AZURE_ALERT_SHARE = 0.8;

/** `state_log.note` prefix of a stage the next run retries after a transient failure. */
const RETRY_NOTE = 'tts retry';

/**
 * SQL condition on `videos`: held at TTS_DONE because the narration is outside its bucket's
 * window (ADR-0001 §1). Only such a video has a Callback Nonce in TTS_DONE: the nonce of its
 * duration alert. It waits for the operator and is never rendered.
 */
export const HELD_FOR_DURATION = `(state = 'TTS_DONE' AND callback_nonce IS NOT NULL)`;

/** What the renderer receives: the narration's length, each segment's span, and every word. */
export interface NarrationTimings {
  durationMs: number;
  /** The hook (0), then each scene; a segment lasts until the next one starts. */
  segments: { startMs: number; endMs: number }[];
  wordBoundaries: WordBoundary[];
}

interface Narration {
  result: TtsResult;
  settings: FitSettings;
  billedChars: number;
}

/**
 * The TTS stage of an approved video (ADR-0001, ADR-0017): `SCRIPT_APPROVED → TTS_RUNNING →
 * TTS_DONE`, counting `tts_attempts`. Synthesizes the hook followed by each scene with the
 * Channel Voice at TTS_RATE and PAUSE_MS, applies Elastic Duration Fitting, and records the
 * rate, total pause and duration. A narration still outside the bucket's window is held at
 * TTS_DONE with a duration alert, in the same transaction, so it can never be rendered.
 * A transient Azure failure is retried with backoff, then on later runs for up to 6 hours
 * (plan §8); any other failure, or one that outlasts that, parks the video in FAILED_TTS
 * with its approved script (ADR-0014).
 *
 * Returns true when the video is ready to render.
 */
export async function runNarrationStage(ctx: PipelineContext, videoId: string): Promise<boolean> {
  if (!enterStage(ctx, videoId, TTS_STAGE)) return false;
  let narration: Narration;
  try {
    narration = await ctx.report.step('tts', () => synthesizeNarration(ctx, videoId));
  } catch (error) {
    if (!(error instanceof TtsError && error.kind === 'transient' && retryNextRun(ctx, videoId, error))) {
      parkStage(ctx, videoId, TTS_STAGE, error);
    }
    return false;
  }
  const { db, ports, config } = ctx;
  const video = getVideo(db, videoId);
  const window = durationWindow(video.target_seconds);
  const { result, settings } = narration;
  const inside = isInsideWindow(result.durationMs, window);
  const gaps = narrationOf(scriptOf(video)).length - 1;
  writeFileSync(pendingPaths(config.dataDir, videoId).timings, JSON.stringify(timingsOf(result)));
  const nonce = writeTransaction(db, () => {
    setColumns(db, videoId, {
      tts_provider: result.provider,
      tts_chars: narration.billedChars,
      tts_rate_pct: settings.ratePct,
      pause_total_ms: settings.pauseMs * gaps,
      duration_ms: result.durationMs,
    });
    const note = inside ? undefined : `duration ${result.durationMs} ms outside ${window.minMs}–${window.maxMs} ms`;
    if (!transitionVideoState(db, ports.clock, { videoId, from: 'TTS_RUNNING', to: 'TTS_DONE', ...(note ? { note } : {}) })) {
      throw new Error(`Video ${videoId} left TTS_RUNNING while it was running`);
    }
    return inside ? null : rotateNonce(db, ports.random, videoId);
  });
  ctx.report.video(videoId, 'TTS_DONE');
  if (nonce === null) return true;
  ctx.report.note(
    `Lời đọc ${(result.durationMs / 1000).toFixed(1)} s lệch cửa sổ thời lượng của nhóm ${video.target_seconds} s; chờ đưa về Cổng 1`,
  );
  await sendDurationAlert(ctx, videoId, nonce);
  return false;
}

/**
 * Resends the duration alert of every held video whose alert never arrived (no message ID
 * saved), with a fresh nonce, without synthesizing again.
 */
export async function resendUnsentDurationAlerts(ctx: PipelineContext): Promise<void> {
  const unsent = ctx.db
    .prepare(`SELECT id FROM videos WHERE ${HELD_FOR_DURATION} AND tg_message_id IS NULL ORDER BY state_updated_at, id`)
    .pluck()
    .all() as string[];
  for (const videoId of unsent) {
    const nonce = rotateNonce(ctx.db, ctx.ports.random, videoId);
    ctx.report.video(videoId, 'TTS_DONE');
    await ctx.report.step('duration alert resend', () => sendDurationAlert(ctx, videoId, nonce));
  }
}

/**
 * After a transient Azure failure, puts the video back to SCRIPT_APPROVED so the next run
 * synthesizes again, while the first transient failure since it was approved (or retried
 * from FAILED_TTS) is less than 6 hours old. Returns false when that window is over.
 */
function retryNextRun(ctx: PipelineContext, videoId: string, error: TtsError): boolean {
  const { db, ports } = ctx;
  const now = ports.clock.now();
  const firstFailure = db
    .prepare(
      `SELECT MIN(at) FROM state_log
       WHERE video_id = @videoId AND from_state = 'TTS_RUNNING' AND to_state = 'SCRIPT_APPROVED' AND note LIKE @note
         AND id > COALESCE((SELECT MAX(id) FROM state_log
                            WHERE video_id = @videoId AND to_state = 'SCRIPT_APPROVED' AND from_state <> 'TTS_RUNNING'), 0)`,
    )
    .pluck()
    .get({ videoId, note: `${RETRY_NOTE}%` }) as string | null;
  const elapsedMs = firstFailure === null ? 0 : now.getTime() - new Date(firstFailure).getTime();
  if (elapsedMs >= RETRY_WINDOW_MS) return false;
  const reason = ctx.log.redact(error.message).slice(0, 300);
  const rolledBack = writeTransaction(db, () => {
    const note = `${RETRY_NOTE}: ${reason}`;
    if (!transitionVideoState(db, ports.clock, { videoId, from: 'TTS_RUNNING', to: 'SCRIPT_APPROVED', note })) return false;
    recordVideoError(db, ctx.log, videoId, error);
    return true;
  });
  if (!rolledBack) return false;
  ctx.log.warn(`TTS for ${videoId} failed transiently; the next run retries: ${reason}`);
  const hoursLeft = ((RETRY_WINDOW_MS - elapsedMs) / 3_600_000).toFixed(1);
  ctx.report.video(videoId, 'SCRIPT_APPROVED');
  ctx.report.note(`Azure lỗi tạm thời (${reason}); lượt sau thử lại, còn tối đa ${hoursLeft} giờ trước khi vào FAILED_TTS`);
  return true;
}

/** One synthesis, with backoff between calls while Azure fails transiently. */
async function synthesizeWithBackoff(ctx: PipelineContext, request: TtsRequest): Promise<TtsResult> {
  for (let call = 1; ; call++) {
    try {
      return await ctx.ports.tts.synthesize(request);
    } catch (error) {
      if (!(error instanceof TtsError && error.kind === 'transient') || call >= CALLS_PER_RUN) throw error;
      ctx.log.warn(`TTS call ${call} failed transiently; backing off: ${error.message}`);
      await ctx.ports.clock.sleep(BACKOFF_BASE_MS * 2 ** (call - 1));
    }
  }
}

/** Synthesizes the narration, then once more with fitted settings when it misses the window. */
async function synthesizeNarration(ctx: PipelineContext, videoId: string): Promise<Narration> {
  const { db, config } = ctx;
  const video = getVideo(db, videoId);
  const segments = narrationOf(scriptOf(video));
  const window = durationWindow(video.target_seconds);
  const outputPath = pendingPaths(config.dataDir, videoId).narration;
  let billedChars = 0;
  const speak = async (settings: FitSettings): Promise<Narration> => {
    const result = await synthesizeWithBackoff(ctx, { segments, ...settings, outputPath });
    billedChars += result.billedChars;
    countAzureChars(ctx, result.billedChars);
    return { result, settings, billedChars };
  };

  const first = await speak({ pauseMs: config.ops.pauseMs, ratePct: config.tts.ratePct });
  const measured = { durationMs: first.result.durationMs, ...first.settings };
  const refit = fitNarration(measured, segments.length - 1, window, config.tts.ratePct);
  return refit === null ? first : speak(refit);
}

/**
 * Adds a call's characters to this month's `azure_chars` (UTC calendar month, an approximation
 * of Azure's billing cycle) and warns in the run report when the month crosses 80% of the free
 * allowance, so an HTTP 429 at the quota is never a surprise (plan §8).
 */
function countAzureChars(ctx: PipelineContext, chars: number): void {
  const period = ctx.ports.clock.now().toISOString().slice(0, 7);
  const { before, after } = addUsage(ctx.db, period, 'azure_chars', chars);
  const threshold = AZURE_MONTHLY_FREE_CHARS * AZURE_ALERT_SHARE;
  if (before < threshold && after >= threshold) {
    const count = (n: number) => n.toLocaleString('en-US');
    const share = Math.round(AZURE_ALERT_SHARE * 100);
    ctx.log.warn(`Azure usage for ${period} reached ${after} of ${AZURE_MONTHLY_FREE_CHARS} characters`);
    ctx.report.note(`⚠️ Azure TTS tháng ${period} đã dùng ${count(after)}/${count(AZURE_MONTHLY_FREE_CHARS)} ký tự (≥ ${share}% hạn mức F0)`);
  }
}

/** Sends the alert and stores its message ID while the nonce is still current; never throws. */
async function sendDurationAlert(ctx: PipelineContext, videoId: string, nonce: string): Promise<void> {
  const video = getVideo(ctx.db, videoId);
  const pauses = narrationOf(scriptOf(video)).length - 1;
  const message = durationAlertMessage({
    videoId,
    targetSeconds: video.target_seconds,
    durationMs: video.duration_ms ?? 0,
    window: durationWindow(video.target_seconds),
    pauseMs: Math.round((video.pause_total_ms ?? 0) / pauses),
    ratePct: video.tts_rate_pct ?? 0,
    nonce,
  });
  try {
    const sent = await ctx.ports.telegram.sendMessage({ chatId: ctx.config.telegram.chatId, ...message });
    ctx.db.prepare(`UPDATE videos SET tg_message_id = ? WHERE id = ? AND callback_nonce = ?`).run(sent.messageId, videoId, nonce);
  } catch (error) {
    ctx.log.error(`duration alert for ${videoId} was not sent`, error);
    ctx.report.note(`Cảnh báo thời lượng của ${videoId} chưa gửi được; lượt sau gửi lại`);
  }
}

function timingsOf(result: TtsResult): NarrationTimings {
  const starts = result.segmentStartsMs;
  return {
    durationMs: result.durationMs,
    segments: starts.map((startMs, index) => ({ startMs, endMs: starts[index + 1] ?? result.durationMs })),
    wordBoundaries: result.wordBoundaries,
  };
}
