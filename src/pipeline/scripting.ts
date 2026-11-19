import { transitionVideoState } from '../db/video-state-store.ts';
import {
  enterReview,
  getVideo,
  recordVideoError,
  releaseTopicAfterLlmFailure,
  replaceClaims,
  scriptOf,
  setColumns,
} from '../db/videos.ts';
import { loadSourcePack } from '../db/source-pack.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { boundsProblems, sceneRange, scriptBounds, type ScriptBounds } from '../domain/duration-bucket.ts';
import { BriefSchema, GeneratedScriptSchema, type Brief, type Script } from '../domain/script.ts';
import type { SourcePackEntry } from '../domain/source-pack.ts';
import type { VideoState } from '../domain/video-states.ts';
import { gate1Message, type ClaimSource } from '../gates/messages.ts';
import type { PipelineContext } from './context.ts';
import { generate, type LlmContext } from '../llm/generation.ts';
import { checkLayer2, layer2ModelsOf } from '../llm/layer2.ts';
import type { ModelPool } from '../llm/models.ts';
import { verifyLayer1 } from '../verification/layer1.ts';
import { formatProblem } from '../verification/problem.ts';
import { resendUnsentReviews } from './resend.ts';

/**
 * Takes a `CREATED` video to Gate 1: Originality Brief, script, verification, then
 * `SCRIPT_REVIEW` before the Gate 1 message is sent (ADR-0001). Any failure before Gate 1
 * ends in the Terminal State `FAILED_LLM` and returns the Topic (plan §10.1).
 *
 * Brief and script come from the run's generators in the ADR-0003 fallback order, with strict
 * structured output and Zod validation. The script must also fit its Duration Bucket, pass
 * the Layer 1 Check against its Source Pack and then Layer 2 (`verify` and `policy` on a
 * cross-family verifier); anything that does not is fed back to the scriptwriter within the
 * one fed-back retry budget of `generate` (plan §7.2), so a drafted script is already verified.
 */
export async function scriptVideo(ctx: PipelineContext, videoId: string, models: ModelPool): Promise<void> {
  const { db, ports, report } = ctx;
  const llmCtx: LlmContext = { db, llm: ports.llm, clock: ports.clock, log: ctx.log, models };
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
    const pack = loadSourcePack(db, videoId);
    const bounds = scriptBounds(video.target_seconds, ctx.config.ops);

    const brief = await report.step('brief', () =>
      generate(llmCtx, videoId, {
        purpose: 'brief',
        schema: BriefSchema,
        schemaName: 'originality_brief',
        prompt: briefPrompt(topic, pack),
        candidates: models.generators(),
      }),
    );
    writeTransaction(db, () => {
      setColumns(db, videoId, { brief_json: JSON.stringify(brief.output) });
      move('BRIEF_READY');
    });

    const script = await report.step('script', () =>
      generate(llmCtx, videoId, {
        purpose: 'script',
        schema: GeneratedScriptSchema,
        schemaName: 'short_script',
        prompt: scriptPrompt(topic, brief.output, pack, bounds),
        candidates: models.generators(),
        problems: async (output) => {
          const layer1 = scriptProblems(output, pack, bounds);
          if (layer1.length > 0) return layer1;
          return (await checkLayer2(llmCtx, videoId, output, pack)).map(formatProblem);
        },
      }),
    );
    writeTransaction(db, () => {
      const json = JSON.stringify(script.output);
      setColumns(db, videoId, { script_json: json, llm_model: script.model });
      replaceClaims(db, videoId, script.output.claims);
      move('SCRIPT_DRAFTED');
    });

    // Layer 1 and Layer 2 both passed inside `generate`; the verifier is kept for Gate 1 (ADR-0002).
    const verifiers = layer2ModelsOf(db, videoId).verifiers;
    writeTransaction(db, () => {
      setColumns(db, videoId, { verifier_llm_model: verifiers.join(', ') });
      move('SCRIPT_VERIFIED');
    });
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
    generatorModel: video.llm_model,
    verifierModel: video.verifier_llm_model,
    // Independence comes from `llm_calls`, not from a column (ADR-0003 §2).
    verifierIndependent: layer2ModelsOf(db, videoId).independent,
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
    ctx.report.note(`Tin duyệt kịch bản của ${videoId} chưa gửi được; lần chạy sau sẽ gửi lại`);
  }
}

/** Resends every Gate 1 message whose ID was never saved, with a fresh nonce (ADR-0001). */
export function resendUnsentGate1(ctx: PipelineContext): Promise<void> {
  return resendUnsentReviews(ctx, {
    state: 'SCRIPT_REVIEW',
    step: 'gate1 resend',
    send: (videoId, nonce) => sendGate1(ctx, videoId, nonce),
  });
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

function scriptPrompt(topic: { title: string }, brief: Brief, pack: readonly SourcePackEntry[], bounds: ScriptBounds) {
  return {
    system:
      'Write a YouTube Shorts script as JSON (schema_version 1). Every claim cites a snapshot_id from ' +
      'the Source Pack and quotes it verbatim; attribute intent to a company or person only when the source ' +
      'says so. The hook is spoken first and is never repeated at the start ' +
      "of the first scene. Give each scene's data as leaves: a dot path such as bars.0.label and its value.",
    user:
      `Topic: ${topic.title}\n[target_seconds:${bounds.targetSeconds}]\n` +
      `Use ${sceneRange(bounds)} scenes. The hook and all scene narrations together have ${bounds.minWords} to ` +
      `${bounds.maxWords} spoken words.\nBrief: ${JSON.stringify(brief)}\n\nSource Pack:\n${formatPack(pack)}`,
  };
}

/**
 * What the scriptwriter is told to fix: fit to the Duration Bucket, then the Layer 1 Check.
 * Both share the fed-back retry budget of `generate` (ticket 06 operator decision).
 */
function scriptProblems(script: Script, pack: readonly SourcePackEntry[], bounds: ScriptBounds): string[] {
  const problems: string[] = [];
  if (script.target_seconds !== bounds.targetSeconds) {
    problems.push(`target_seconds is ${script.target_seconds} but the video was assigned ${bounds.targetSeconds}`);
  }
  problems.push(...boundsProblems(script, bounds));
  problems.push(...verifyLayer1(script, pack).map(formatProblem));
  return problems;
}

function failBeforeGate1(ctx: PipelineContext, videoId: string, state: VideoState, error: unknown): void {
  const { db, ports } = ctx;
  ctx.log.error(`scripting ${videoId} failed in ${state}`, error);
  const topic = writeTransaction(db, () => {
    const moved = transitionVideoState(db, ports.clock, { videoId, from: state, to: 'FAILED_LLM', note: 'scripting failed' });
    if (!moved) return null;
    recordVideoError(db, ctx.log, videoId, error);
    return releaseTopicAfterLlmFailure(db, getVideo(db, videoId).topic_id);
  });
  // The run report, sent to Telegram after every run, is the operator's alert (plan §7.2).
  ctx.report.video(videoId, 'FAILED_LLM');
  ctx.report.note(`Lỗi: ${ctx.log.redact(error instanceof Error ? error.message : String(error)).slice(0, 300)}`);
  if (topic?.status === 'blocked') ctx.report.note(`Topic ${topic.slug} đã chuyển sang blocked sau 3 lần lỗi`);
}
