import { transitionVideoState } from '../db/video-state-store.ts';
import {
  enterReview,
  getVideo,
  recordVideoError,
  releaseTopicAfterLlmFailure,
  replaceClaims,
  setColumns,
} from '../db/videos.ts';
import { loadSourcePack } from '../db/source-pack.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { recentVideos, type RecentVideo } from '../db/recent-videos.ts';
import {
  ANGLE_TYPES,
  COMPONENT_HASH_WINDOW,
  componentHash,
  componentSequence,
  STRUCTURE_TEMPLATES,
  type StructureTemplate,
} from '../domain/anti-repetition.ts';
import { boundsProblems, sceneRange, scriptBounds, type ScriptBounds } from '../domain/duration-bucket.ts';
import { BriefSchema, GeneratedScriptSchema, type Brief, type Script } from '../domain/script.ts';
import type { SourcePackEntry } from '../domain/source-pack.ts';
import type { VideoState } from '../domain/video-states.ts';
import { sendGate1Message } from '../gates/gate1.ts';
import type { PipelineContext } from './context.ts';
import { generate, type LlmContext } from '../llm/generation.ts';
import { checkLayer2, layer2ModelsOf } from '../llm/layer2.ts';
import { promptMarker } from '../llm/prompt-markers.ts';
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
 *
 * Anti-repetition (ADR-0009 §1, plan §7.1, §9): both prompts show the recent videos; the brief's
 * Angle Type must differ from the previous video's, the script must follow the brief's Angle
 * Type and the Structure Template admission assigned, and its `component_hash` must differ
 * from those of the last 5 videos. A breach is fed back like any other problem.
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
    const structure = STRUCTURE_TEMPLATES.find((template) => template.id === video.structure_id);
    if (structure === undefined) throw new Error(`Video ${videoId} has no known Structure Template (${video.structure_id})`);
    const recent = recentVideos(db, {
      limit: Math.max(ctx.config.ops.antiRepetitionN, COMPONENT_HASH_WINDOW),
      excludeVideoId: videoId,
    });
    // Every video in Gate 1 plus the N most recent past it (ADR-0009 §1).
    const shown = [
      ...recent.filter((video) => video.inReview),
      ...recent.filter((video) => !video.inReview).slice(0, ctx.config.ops.antiRepetitionN),
    ];
    const previous = recent[0];
    const angles = ANGLE_TYPES.filter((angle) => angle !== previous?.angleType);
    const recentHashes = new Set(recent.slice(0, COMPONENT_HASH_WINDOW).map((video) => video.componentHash));

    const brief = await report.step('brief', () =>
      generate(llmCtx, videoId, {
        purpose: 'brief',
        schema: BriefSchema,
        schemaName: 'originality_brief',
        prompt: briefPrompt(topic, pack, angles, shown),
        candidates: models.generators(),
        problems: (output) =>
          (angles as readonly string[]).includes(output.angle_type)
            ? []
            : [`angle_type ${output.angle_type} was used by the previous video; choose one of ${angles.join(', ')}`],
      }),
    );
    writeTransaction(db, () => {
      setColumns(db, videoId, { brief_json: JSON.stringify(brief.output), angle_type: brief.output.angle_type });
      move('BRIEF_READY');
    });

    const script = await report.step('script', () =>
      generate(llmCtx, videoId, {
        purpose: 'script',
        schema: GeneratedScriptSchema,
        schemaName: 'short_script',
        prompt: scriptPrompt(topic, brief.output, pack, bounds, structure, shown),
        candidates: models.generators(),
        problems: async (output) => {
          const layer1 = [
            ...repetitionProblems(output, brief.output, structure.id, recentHashes),
            ...scriptProblems(output, pack, bounds),
          ];
          if (layer1.length > 0) return layer1;
          return (await checkLayer2(llmCtx, videoId, output, pack)).map(formatProblem);
        },
      }),
    );
    writeTransaction(db, () => {
      const json = JSON.stringify(script.output);
      setColumns(db, videoId, { script_json: json, llm_model: script.model, component_hash: componentHash(script.output) });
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
  db.prepare(`UPDATE videos SET script_original_json = script_json WHERE id = ? AND script_original_json IS NULL`).run(videoId);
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
  try {
    await sendGate1Message({ db: ctx.db, telegram: ctx.ports.telegram, chatId: ctx.config.telegram.chatId }, videoId, nonce);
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

/**
 * Prompt markers `[snapshot:<id>]`, `[target_seconds:<n>]`, `[angle_types:<a>,<b>]`,
 * `[angle_type:<a>]` and `[structure_id:<id>]` are part of the contract.
 */
function formatPack(pack: readonly SourcePackEntry[]): string {
  return pack.map((entry) => `${promptMarker('snapshot', entry.id)} ${entry.url}\n${entry.text}`).join('\n\n');
}

/** The anti-repetition context shown to the model, most recent first (story 22). */
function formatRecent(shown: readonly RecentVideo[]): string {
  if (shown.length === 0) return 'Recent videos: none yet.';
  const lines = shown.map((video, i) => {
    const parts = [
      `title: ${video.title ?? '(none)'}`,
      `hook: ${video.script?.hook ?? '(none)'}`,
      `thesis: ${video.brief?.thesis ?? '(none)'}`,
      `angle_type: ${video.angleType ?? '(none)'}`,
      `structure_id: ${video.structureId ?? '(none)'}`,
      `components: ${video.script === null ? '(none)' : componentSequence(video.script).join(' > ')}`,
    ];
    return `${i + 1}. ${parts.join(' | ')}`;
  });
  return `Recent videos, most recent first; do not repeat their thesis, hook or wording:\n${lines.join('\n')}`;
}

function briefPrompt(
  topic: { title: string; angle_seed: string | null },
  pack: readonly SourcePackEntry[],
  angles: readonly string[],
  shown: readonly RecentVideo[],
) {
  return {
    system:
      'Write an Originality Brief as JSON: thesis, mechanism, boundary_condition, counterexample, angle_type. ' +
      'Use only the Source Pack. The thesis is an argument, not a summary, and differs from recent videos.',
    user:
      `Topic: ${topic.title}\nAngle seed: ${topic.angle_seed ?? ''}\n` +
      `Choose angle_type from ${promptMarker('angle_types', angles.join(','))}\n${formatRecent(shown)}\n\n` +
      `Source Pack:\n${formatPack(pack)}`,
  };
}

function scriptPrompt(
  topic: { title: string },
  brief: Brief,
  pack: readonly SourcePackEntry[],
  bounds: ScriptBounds,
  structure: StructureTemplate,
  shown: readonly RecentVideo[],
) {
  return {
    system:
      'Write a YouTube Shorts script as JSON (schema_version 1). Every claim cites a snapshot_id from ' +
      'the Source Pack and quotes it verbatim; attribute intent to a company or person only when the source ' +
      'says so. The hook is spoken first and is never repeated at the start ' +
      "of the first scene. Give each scene's data as leaves: a dot path such as bars.0.label and its value.",
    user:
      `Topic: ${topic.title}\n${promptMarker('target_seconds', bounds.targetSeconds)}\n` +
      `Use ${sceneRange(bounds)} scenes. The hook and all scene narrations together have ${bounds.minWords} to ` +
      `${bounds.maxWords} spoken words.\n` +
      `Follow the Structure Template ${promptMarker('structure_id', structure.id)} (${structure.arc}) and the brief's ` +
      `${promptMarker('angle_type', brief.angle_type)}. Do not reuse the component order of a recent video.\n` +
      `${formatRecent(shown)}\nBrief: ${JSON.stringify(brief)}\n\nSource Pack:\n${formatPack(pack)}`,
  };
}

/** Anti-repetition breaches the scriptwriter is told to fix (stories 21, 26). */
function repetitionProblems(
  script: Script,
  brief: Brief,
  structureId: string,
  recentHashes: ReadonlySet<string | null>,
): string[] {
  const problems: string[] = [];
  if (script.angle_type !== brief.angle_type) {
    problems.push(`angle_type is ${script.angle_type} but the brief chose ${brief.angle_type}`);
  }
  if (script.structure_id !== structureId) {
    problems.push(`structure_id is ${script.structure_id} but this video must follow ${structureId}`);
  }
  if (recentHashes.has(componentHash(script))) {
    problems.push(
      `the scene components (${componentSequence(script).join(' > ')}) repeat one of the last ` +
        `${COMPONENT_HASH_WINDOW} videos; change the components or their order`,
    );
  }
  return problems;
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
