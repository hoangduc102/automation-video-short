import type { ApproverConfig } from '../config/config.ts';
import type { Db } from '../db/database.ts';
import { loadSourcePack } from '../db/source-pack.ts';
import { replaceClaims, rotateNonce, scriptOf, setColumns, type VideoRecord } from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { boundsProblems, scriptBounds } from '../domain/duration-bucket.ts';
import { ScriptSchema, type Script } from '../domain/script.ts';
import { applyEdits, changedEdits, editKeyOf, parseEditReply, sheetValues, type EditError, type EditLine } from '../gates/edit-parse.ts';
import { editMetrics } from '../gates/edit-metrics.ts';
import { editSheetMessages } from '../gates/edit-sheet.ts';
import { sendGate1Message } from '../gates/gate1.ts';
import type { LlmContext } from '../llm/generation.ts';
import { checkLayer2, layer2ModelsOf } from '../llm/layer2.ts';
import { configuredModels, ModelPool } from '../llm/models.ts';
import type { Logger } from '../logging/logger.ts';
import type { Clock } from '../ports/clock.ts';
import type { LlmClient } from '../ports/llm.ts';
import type { RandomSource } from '../ports/random.ts';
import type { MessageUpdate, TelegramClient } from '../ports/telegram.ts';
import { escapeHtml } from '../telegram/html.ts';
import { verifyLayer1 } from '../verification/layer1.ts';
import { normalizeForComparison } from '../verification/normalize.ts';
import type { VerificationProblem } from '../verification/problem.ts';

/** What Gate 1 editing needs from the approver (ADR-0001 §3, ADR-0010). */
export interface EditDeps {
  db: Db;
  config: ApproverConfig;
  telegram: TelegramClient;
  clock: Clock;
  random: RandomSource;
  llm: LlmClient;
  log: Logger;
}

/** Errors listed in one refusal; more are summarized, so the reply stays one message. */
const MAX_LISTED_ERRORS = 20;
const ERROR_CHARS = 300;
/** Telegram limits message text to 4096 characters. */
const MESSAGE_LIMIT = 4096;

/**
 * Sends the Edit Sheet of a video in `SCRIPT_REVIEW` with force-reply, and records its
 * message IDs as valid reply targets of the current script version. State, nonce and the
 * Gate 1 buttons are untouched (ADR-0010 §3). Pressing Edit again adds the new sheet's
 * messages to the targets of the same version.
 */
export async function sendEditSheet(deps: EditDeps, video: VideoRecord): Promise<void> {
  const texts = editSheetMessages({ videoId: video.id, version: video.script_version, script: scriptOf(video) });
  const ids: number[] = [];
  try {
    for (const text of texts) {
      const sent = await deps.telegram.sendMessage({
        chatId: deps.config.telegram.chatId,
        text,
        replyMarkup: { kind: 'force_reply' },
      });
      ids.push(sent.messageId);
    }
  } finally {
    // The parts that did arrive stay valid reply targets even when a later part failed.
    if (ids.length > 0) addReplyTargets(deps.db, video, ids);
  }
}

/** Adds sheet message IDs while the sheet still shows the current version of a script under review. */
function addReplyTargets(db: Db, video: VideoRecord, ids: readonly number[]): void {
  db
    .prepare(
      `UPDATE videos SET edit_sheet_message_ids_json = (
         SELECT json_group_array(value) FROM (
           SELECT value FROM json_each(COALESCE(edit_sheet_message_ids_json, '[]'))
           UNION ALL SELECT value FROM json_each(?)
         )
       ) WHERE id = ? AND state = 'SCRIPT_REVIEW' AND script_version = ?`,
    )
    .run(JSON.stringify(ids), video.id, video.script_version);
}

/**
 * An operator message: a reply to the current Gate 1 message or Edit Sheet of a script under
 * review is an edit, verified synchronously and applied all-or-nothing (ADR-0001 §3,
 * ADR-0010 §2–3). Zod, the Duration Bucket fit, the Layer 1 Check and Layer 2 must all pass;
 * otherwise the reply lists the errors per line and the script is unchanged. An accepted edit
 * becomes the next `script_version` with a new nonce, an audit row in `script_edits`, and a
 * fresh Gate 1 message. Never throws for the operator's input.
 */
export async function handleEditReply(deps: EditDeps, update: MessageUpdate): Promise<void> {
  if (update.replyToMessageId === undefined) {
    await say(deps, 'Để sửa kịch bản: bấm <b>Sửa</b> trên tin Cổng 1, rồi reply vào Edit Sheet với các dòng cần đổi.', update.messageId);
    return;
  }
  const video = videoRepliedTo(deps.db, update.replyToMessageId);
  if (video === undefined) {
    await refuseOutdated(deps, update);
    return;
  }
  const script = scriptOf(video);
  const version = video.script_version;
  const parsed = parseEditReply(update.text, script);
  if (!parsed.ok) {
    await refuse(deps, update, version, parsed.errors);
    return;
  }
  const changed = changedEdits(script, parsed.edits, sameValue);
  if (changed.length === 0) {
    await say(deps, `Bản sửa không đổi gì so với phiên bản ${version}; kịch bản giữ nguyên.`, update.messageId);
    return;
  }

  let verified: { script: Script } | { errors: EditError[] };
  try {
    verified = await verifyEdit(deps, video, applyEdits(script, changed), changed);
  } catch (error) {
    deps.log.error(`could not verify the Gate 1 edit of ${video.id}`, error);
    const why = deps.log.redact(error instanceof Error ? error.message : String(error)).slice(0, ERROR_CHARS);
    await say(
      deps,
      `⚠️ Chưa kiểm chứng được bản sửa (${escapeHtml(why)}); kịch bản giữ nguyên ở phiên bản ${version}. Hãy gửi lại sau.`,
      update.messageId,
    );
    return;
  }
  if ('errors' in verified) {
    await refuse(deps, update, version, verified.errors);
    return;
  }

  const keys = changed.map((edit) => edit.key);
  const nonce = acceptEdit(deps, video, verified.script, {
    changedFields: keys,
    before: sheetValues(script, keys),
    after: sheetValues(verified.script, keys),
  });
  if (nonce === null) {
    await say(deps, 'Video không còn chờ duyệt ở phiên bản này; bản sửa không được áp dụng.', update.messageId);
    return;
  }
  if (video.tg_message_id !== null) await removeButtons(deps, video.tg_message_id);
  try {
    await sendGate1Message({ db: deps.db, telegram: deps.telegram, chatId: deps.config.telegram.chatId }, video.id, nonce);
  } catch (error) {
    // The edit is recorded; the next run-once resends Gate 1 (tg_message_id is NULL).
    deps.log.error(`the Gate 1 message of ${video.id} version ${version + 1} was not sent; run-once resends it`, error);
  }
}

/** The video in review whose current Gate 1 message or Edit Sheet the reply answers. */
function videoRepliedTo(db: Db, messageId: number): VideoRecord | undefined {
  return db
    .prepare(
      `SELECT * FROM videos WHERE state = 'SCRIPT_REVIEW' AND (tg_message_id = @id OR EXISTS (
         SELECT 1 FROM json_each(COALESCE(edit_sheet_message_ids_json, '[]')) WHERE value = @id))`,
    )
    .get({ id: messageId }) as VideoRecord | undefined;
}

/** Normalized comparison (ADR-0010 §2). */
function sameValue(a: string, b: string): boolean {
  return normalizeForComparison(a) === normalizeForComparison(b);
}

/**
 * Zod, the Duration Bucket fit, the Layer 1 Check, then Layer 2 on a verifier chosen by
 * Cross-Family Verification against the script's generator (ADR-0003). Throws when Layer 2
 * cannot run (no verifier, provider failures), which leaves the script unchanged too.
 */
async function verifyEdit(
  deps: EditDeps,
  video: VideoRecord,
  candidate: Script,
  edits: readonly EditLine[],
): Promise<{ script: Script } | { errors: EditError[] }> {
  const lineOf = new Map(edits.map((edit) => [edit.key, edit.line]));
  const toError = (problem: VerificationProblem): EditError => {
    const key = editKeyOf(problem.path);
    const message =
      problem.unbackedNumber !== undefined
        ? `Number ${problem.unbackedNumber} has no matching claim; remove the number or Reject the script`
        : problem.message;
    return { line: key === null ? null : (lineOf.get(key) ?? null), key: key ?? pathLabel(problem.path), message };
  };

  const parsed = ScriptSchema.safeParse(candidate);
  if (!parsed.success) {
    return { errors: parsed.error.issues.map((issue) => toError({ path: issue.path as (string | number)[], message: issue.message })) };
  }
  const script = parsed.data;
  const pack = loadSourcePack(deps.db, video.id);
  const errors: EditError[] = [
    ...boundsProblems(script, scriptBounds(video.target_seconds, deps.config.ops)).map((message) => ({ line: null, key: null, message })),
    ...verifyLayer1(script, pack).map(toError),
  ];
  if (errors.length > 0) return { errors };

  const llmCtx: LlmContext = {
    db: deps.db,
    llm: deps.llm,
    clock: deps.clock,
    log: deps.log,
    // Every configured model; one that fails is left out for this edit only.
    models: new ModelPool(configuredModels(deps.config.llm).map((entry) => entry.ref)),
  };
  const layer2 = await checkLayer2(llmCtx, video.id, script, pack);
  return layer2.length > 0 ? { errors: layer2.map(toError) } : { script };
}

function pathLabel(path: readonly (string | number)[]): string | null {
  return path.length === 0 ? null : path.join('.');
}

/**
 * Replaces the script of the version that was edited, in one transaction: script, claims
 * (re-inserted whenever the script changes, ADR-0002), the next version, the audit row and a
 * new nonce; the old Edit Sheet stops being a reply target. Null when the video left review
 * or another edit won.
 */
function acceptEdit(
  deps: EditDeps,
  video: VideoRecord,
  script: Script,
  audit: { changedFields: string[]; before: Record<string, string>; after: Record<string, string> },
): string | null {
  const { db } = deps;
  const verifiers = layer2ModelsOf(db, video.id).verifiers.join(', ');
  return writeTransaction(db, () => {
    const updated = db
      .prepare(
        `UPDATE videos SET script_json = ?, script_version = script_version + 1, edit_sheet_message_ids_json = NULL,
           verifier_llm_model = ?
         WHERE id = ? AND state = 'SCRIPT_REVIEW' AND script_version = ?`,
      )
      .run(JSON.stringify(script), verifiers, video.id, video.script_version);
    if (updated.changes === 0) return null;
    replaceClaims(db, video.id, script.claims);
    db.prepare(
      `INSERT INTO script_edits (video_id, version, at, changed_fields_json, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      video.id,
      video.script_version + 1,
      deps.clock.now().toISOString(),
      JSON.stringify(audit.changedFields),
      JSON.stringify(audit.before),
      JSON.stringify(audit.after),
    );
    return rotateNonce(db, deps.random, video.id);
  });
}

/**
 * Lists the errors, per reply line where known; the script stays as it was. Errors that do not
 * fit Telegram's 4096 characters (or past MAX_LISTED_ERRORS) are counted, never cut mid-line,
 * so the refusal always arrives.
 */
async function refuse(deps: EditDeps, update: MessageUpdate, version: number, errors: readonly EditError[]): Promise<void> {
  const head = `❌ <b>Bản sửa không được áp dụng</b>; kịch bản giữ nguyên ở phiên bản ${version}.`;
  const foot = 'Sửa lại rồi reply vào Edit Sheet, hoặc bấm Loại.';
  // Room for "• … và NN lỗi khác" and the newlines around it.
  let room = MESSAGE_LIMIT - head.length - foot.length - 40;
  const listed: string[] = [];
  for (const error of errors.slice(0, MAX_LISTED_ERRORS)) {
    const where = [error.line === null ? null : `dòng ${error.line}`, error.key === null ? null : `<code>${escapeHtml(error.key)}</code>`]
      .filter((part) => part !== null)
      .join(' · ');
    const line = `• ${where === '' ? '' : `${where}: `}${escapeHtml(error.message.slice(0, ERROR_CHARS))}`;
    if (line.length + 1 > room) break;
    listed.push(line);
    room -= line.length + 1;
  }
  const more = errors.length > listed.length ? [`• … và ${errors.length - listed.length} lỗi khác`] : [];
  await say(deps, [head, ...listed, ...more, foot].join('\n'), update.messageId);
}

/**
 * A reply to a message that is not the current Gate 1 message or Edit Sheet of a script under
 * review (an older version, or a video that left review): refused, pointing at the latest
 * Gate 1 message when exactly one script is under review (ADR-0010 §3).
 */
async function refuseOutdated(deps: EditDeps, update: MessageUpdate): Promise<void> {
  const latest = deps.db
    .prepare(`SELECT tg_message_id FROM videos WHERE state = 'SCRIPT_REVIEW' AND tg_message_id IS NOT NULL`)
    .pluck()
    .all() as number[];
  const pointer =
    latest.length === 1
      ? 'Hãy bấm Sửa trên tin Cổng 1 mới nhất (tin được trả lời ở đây) và reply vào Edit Sheet mới.'
      : 'Hãy bấm Sửa trên tin Cổng 1 mới nhất và reply vào Edit Sheet mới.';
  await say(
    deps,
    `Tin bạn trả lời không phải tin Cổng 1 hay Edit Sheet của phiên bản hiện tại, nên bản sửa không được áp dụng. ${pointer}`,
    latest.length === 1 ? latest[0]! : update.messageId,
  );
}

/**
 * Edit metrics at a `SCRIPT_REVIEW → SCRIPT_APPROVED` transition, in its transaction
 * (ADR-0010 §4, ADR-0015 §2): the approved script against the frozen `script_original_json`,
 * and `edit_count` as every accepted edit of the video. First-Pass Approval is the last
 * approval with `edit_count = 0`.
 */
export function recordEditMetrics(db: Db, videoId: string): void {
  const row = db.prepare(`SELECT script_json, script_original_json FROM videos WHERE id = ?`).get(videoId) as {
    script_json: string;
    script_original_json: string | null;
  };
  const final = JSON.parse(row.script_json) as Script;
  const metrics = editMetrics(row.script_original_json === null ? final : (JSON.parse(row.script_original_json) as Script), final);
  const editCount = db.prepare(`SELECT COUNT(*) FROM script_edits WHERE video_id = ?`).pluck().get(videoId) as number;
  setColumns(db, videoId, {
    edit_count: editCount,
    edit_ratio: metrics.editRatio,
    edit_words_ratio: metrics.editWordsRatio,
    aux_edited_fields_count: metrics.auxEditedFieldsCount,
  });
}

async function say(deps: EditDeps, text: string, replyToMessageId: number): Promise<void> {
  try {
    await deps.telegram.sendMessage({ chatId: deps.config.telegram.chatId, text, replyToMessageId });
  } catch (error) {
    deps.log.error('could not answer the operator message', error);
  }
}

async function removeButtons(deps: EditDeps, messageId: number): Promise<void> {
  try {
    await deps.telegram.editReplyMarkup({ chatId: deps.config.telegram.chatId, messageId });
  } catch (error) {
    deps.log.error(`could not remove the buttons of message ${messageId}`, error);
  }
}
