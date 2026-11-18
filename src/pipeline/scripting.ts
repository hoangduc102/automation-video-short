import type { ZodType } from 'zod';
import { transitionVideoState } from '../db/video-state-store.ts';
import {
  enterReview,
  getVideo,
  releaseTopicAfterLlmFailure,
  replaceClaims,
  rotateNonce,
  scriptOf,
  setColumns,
} from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { BriefSchema, ScriptSchema, type Brief, type Script } from '../domain/script.ts';
import type { VideoState } from '../domain/video-states.ts';
import { gate1Message, type ClaimSource } from '../gates/messages.ts';
import { describeError } from '../logging/logger.ts';
import type { LlmPurpose } from '../ports/llm.ts';
import type { PipelineContext } from './context.ts';

interface SourcePackEntry {
  id: number;
  url: string;
  text: string;
}

/**
 * Takes a `CREATED` video to Gate 1: Originality Brief, script, verification, then
 * `SCRIPT_REVIEW` before the Gate 1 message is sent (ADR-0001). Any failure before Gate 1
 * ends in the Terminal State `FAILED_LLM` and returns the Topic (plan §10.1).
 *
 * Walking-skeleton version: verification is schema plus Source Pack integrity only; Layer 1
 * and Layer 2 (tickets 06, 07), retries and the fallback chain (ticket 05) come later.
 */
export async function scriptVideo(ctx: PipelineContext, videoId: string): Promise<void> {
  const { db, ports, report } = ctx;
  const clock = ports.clock;
  let state: VideoState = 'CREATED';
  const move = (to: VideoState) => {
    if (!transitionVideoState(db, clock, { videoId, from: state, to })) {
      throw new Error(`Video ${videoId} left ${state} while it was being scripted`);
    }
    state = to;
  };
  try {
    const video = getVideo(db, videoId);
    const topic = db.prepare(`SELECT title, angle_seed FROM topics WHERE id = ?`).get(video.topic_id) as {
      title: string;
      angle_seed: string | null;
    };
    const pack = sourcePack(ctx, videoId);

    const brief = await report.step('brief', () =>
      callLlm(ctx, videoId, 'brief', BriefSchema, 'originality_brief', briefPrompt(topic, pack)),
    );
    writeTransaction(db, () => {
      setColumns(db, videoId, { brief_json: JSON.stringify(brief.output) });
      move('BRIEF_READY');
    });

    const script = await report.step('script', () =>
      callLlm(ctx, videoId, 'script', ScriptSchema, 'short_script', scriptPrompt(topic, brief.output, pack, video.target_seconds)),
    );
    writeTransaction(db, () => {
      const json = JSON.stringify(script.output);
      setColumns(db, videoId, { script_json: json, llm_model: script.model });
      replaceClaims(db, videoId, script.output.claims);
      move('SCRIPT_DRAFTED');
    });

    await report.step('verify', () => verifyScript(script.output, pack, video.target_seconds));
    move('SCRIPT_VERIFIED');
  } catch (error) {
    failBeforeGate1(ctx, videoId, state, error);
    return;
  }

  // The script is final for Gate 1: freeze the original for edit metrics (ADR-0010).
  db.prepare(`UPDATE videos SET script_original_json = script_json WHERE id = ?`).run(videoId);
  const nonce = enterReview(db, clock, ports.random, { videoId, from: 'SCRIPT_VERIFIED', to: 'SCRIPT_REVIEW' });
  if (nonce === null) throw new Error(`Video ${videoId} left SCRIPT_VERIFIED before Gate 1`);
  report.video(videoId, 'SCRIPT_REVIEW');
  await report.step('gate1', () => sendGate1(ctx, videoId, nonce));
}

/**
 * Sends (or resends) the Gate 1 message for a video in `SCRIPT_REVIEW` and stores its
 * message ID. A send failure is logged and left for the next run's resend.
 */
export async function sendGate1(ctx: PipelineContext, videoId: string, nonce: string): Promise<void> {
  const { db } = ctx;
  const video = getVideo(db, videoId);
  const topicTitle = db.prepare(`SELECT title FROM topics WHERE id = ?`).pluck().get(video.topic_id) as string;
  const message = gate1Message({
    videoId,
    topicTitle,
    brief: JSON.parse(video.brief_json!) as Brief,
    script: scriptOf(video),
    sources: claimSources(ctx, videoId),
    generatorModel: video.llm_model ?? 'unknown',
    nonce,
  });
  try {
    const sent = await ctx.ports.telegram.sendMessage({
      chatId: ctx.config.telegram.chatId,
      text: message.text,
      replyMarkup: message.replyMarkup,
    });
    db.prepare(`UPDATE videos SET tg_message_id = ? WHERE id = ? AND callback_nonce = ?`).run(sent.messageId, videoId, nonce);
  } catch (error) {
    ctx.log.error(`gate1 message for ${videoId} was not sent; it is resent on the next run`, error);
    ctx.report.note(`gate1 send failed for ${videoId}; retried next run`);
  }
}

/** Resends every Gate 1 message whose ID was never saved, with a fresh nonce (ADR-0001). */
export async function resendUnsentGate1(ctx: PipelineContext): Promise<void> {
  const pending = ctx.db
    .prepare(`SELECT id FROM videos WHERE state = 'SCRIPT_REVIEW' AND tg_message_id IS NULL ORDER BY created_at`)
    .pluck()
    .all() as string[];
  for (const videoId of pending) {
    const nonce = rotateNonce(ctx.db, ctx.ports.random, videoId);
    await ctx.report.step('gate1 resend', () => sendGate1(ctx, videoId, nonce));
  }
}

async function callLlm<T>(
  ctx: PipelineContext,
  videoId: string,
  purpose: LlmPurpose,
  schema: ZodType<T>,
  schemaName: string,
  prompt: { system: string; user: string },
) {
  const model = { provider: 'groq' as const, model: ctx.config.llm.groqModel };
  const at = ctx.ports.clock.now().toISOString();
  const record = ctx.db.prepare(
    `INSERT INTO llm_calls (video_id, purpose, provider, model, attempt, tokens_in, tokens_out, latency_ms, ok, error, at)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
  );
  try {
    const result = await ctx.ports.llm.generateJSON({ purpose, model, schema, schemaName, ...prompt });
    record.run(videoId, purpose, result.provider, result.model, result.tokensIn, result.tokensOut, result.latencyMs, 1, null, at);
    return result;
  } catch (error) {
    record.run(videoId, purpose, model.provider, model.model, null, null, null, 0, ctx.log.redact(describeError(error)).slice(0, 2000), at);
    throw error;
  }
}

function sourcePack(ctx: PipelineContext, videoId: string): SourcePackEntry[] {
  return ctx.db
    .prepare(
      `SELECT s.id, s.url, s.text FROM video_snapshots v JOIN source_snapshots s ON s.id = v.snapshot_id
       WHERE v.video_id = ? ORDER BY s.id`,
    )
    .all(videoId) as SourcePackEntry[];
}

function claimSources(ctx: PipelineContext, videoId: string): ClaimSource[] {
  return ctx.db
    .prepare(
      `SELECT c.id AS claimId, c.source_quote AS quote, s.url FROM claims c
       JOIN source_snapshots s ON s.id = c.snapshot_id WHERE c.video_id = ? ORDER BY c.id`,
    )
    .all(videoId) as ClaimSource[];
}

/** Prompt markers `[snapshot:<id>]` and `[target_seconds:<n>]` are part of the contract. */
function formatPack(pack: readonly SourcePackEntry[]): string {
  return pack.map((entry) => `[snapshot:${entry.id}] ${entry.url}\n${entry.text}`).join('\n\n');
}

function briefPrompt(topic: { title: string; angle_seed: string | null }, pack: readonly SourcePackEntry[]) {
  return {
    system:
      'Write an Originality Brief as JSON: thesis, mechanism, boundary_condition, counterexample, angle_type. ' +
      'Use only the Source Pack.',
    user: `Topic: ${topic.title}\nAngle seed: ${topic.angle_seed ?? ''}\n\nSource Pack:\n${formatPack(pack)}`,
  };
}

function scriptPrompt(
  topic: { title: string },
  brief: Brief,
  pack: readonly SourcePackEntry[],
  targetSeconds: number,
) {
  return {
    system:
      'Write a YouTube Shorts script as JSON (schema_version 1). Every claim cites a snapshot_id from ' +
      'the Source Pack and quotes it verbatim.',
    user:
      `Topic: ${topic.title}\n[target_seconds:${targetSeconds}]\nBrief: ${JSON.stringify(brief)}\n\n` +
      `Source Pack:\n${formatPack(pack)}`,
  };
}

/** Skeleton verification: the script fits the assigned bucket and cites only its Source Pack. */
function verifyScript(script: Script, pack: readonly SourcePackEntry[], targetSeconds: number): void {
  if (script.target_seconds !== targetSeconds) {
    throw new Error(`script targets ${script.target_seconds}s but the video was assigned ${targetSeconds}s`);
  }
  const snapshotIds = new Set(pack.map((entry) => entry.id));
  const claimIds = new Set(script.claims.map((claim) => claim.id));
  for (const claim of script.claims) {
    if (!snapshotIds.has(claim.snapshot_id)) throw new Error(`claim ${claim.id} cites a snapshot outside the Source Pack`);
  }
  for (const scene of script.scenes) {
    for (const claimId of scene.claim_ids) {
      if (!claimIds.has(claimId)) throw new Error(`scene ${scene.id} references unknown claim ${claimId}`);
    }
  }
}

function failBeforeGate1(ctx: PipelineContext, videoId: string, state: VideoState, error: unknown): void {
  const { db, ports } = ctx;
  ctx.log.error(`scripting ${videoId} failed in ${state}`, error);
  writeTransaction(db, () => {
    const moved = transitionVideoState(db, ports.clock, { videoId, from: state, to: 'FAILED_LLM', note: 'scripting failed' });
    if (!moved) return;
    setColumns(db, videoId, { error: ctx.log.redact(describeError(error)).slice(0, 2000) });
    releaseTopicAfterLlmFailure(db, getVideo(db, videoId).topic_id);
  });
  ctx.report.video(videoId, 'FAILED_LLM');
  ctx.report.note(`error: ${ctx.log.redact(error instanceof Error ? error.message : String(error)).slice(0, 300)}`);
}
