import type { BucketSlot } from '../domain/duration-bucket.ts';
import { generateCallbackNonce, generateVideoId } from '../domain/ids.ts';
import type { Claim, Script } from '../domain/script.ts';
import { describeError, type Logger } from '../logging/logger.ts';
import type { VideoState } from '../domain/video-states.ts';
import type { Clock } from '../ports/clock.ts';
import type { RandomSource } from '../ports/random.ts';
import type { Db } from './database.ts';
import { transitionVideoState } from './video-state-store.ts';
import { writeTransaction } from './write-transaction.ts';

/** The `videos` columns the walking skeleton reads. */
export interface VideoRecord {
  id: string;
  topic_id: number;
  state: VideoState;
  target_seconds: number;
  /** The Structure Template admission assigned (ADR-0009 §1). */
  structure_id: string | null;
  brief_json: string | null;
  script_json: string | null;
  /** The first verified script sent to Gate 1, frozen for edit metrics (ADR-0010 §4). */
  script_original_json: string | null;
  /** Starts at 1; each accepted Gate 1 edit adds one (ADR-0010 §3). */
  script_version: number;
  /** Message IDs of the current version's Edit Sheet, as a JSON array; null when none was sent. */
  edit_sheet_message_ids_json: string | null;
  llm_model: string | null;
  /** The model(s) whose `verify` and `policy` answers passed the script, for Gate 1 (ADR-0002). */
  verifier_llm_model: string | null;
  tts_provider: string | null;
  /** Render stage starts, at most 2 (ADR-0001). */
  render_attempts: number;
  /** Speech rate the narration was finally spoken at, in percent (Elastic Duration Fitting). */
  tts_rate_pct: number | null;
  /** Total silence between segments of the narration. */
  pause_total_ms: number | null;
  duration_ms: number | null;
  file_bytes: number | null;
  tg_message_id: number | null;
  callback_nonce: string | null;
  privacy_requested: string | null;
  /** ISO 8601 UTC Publish Slot of a scheduled video. */
  publish_at: string | null;
}

export function getVideo(db: Db, videoId: string): VideoRecord {
  const video = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId) as VideoRecord | undefined;
  if (!video) throw new Error(`Video ${videoId} not found`);
  return video;
}

/** The Callback Nonce is the sole lookup key for a button press (ADR-0004). */
export function findVideoByNonce(db: Db, nonce: string): VideoRecord | undefined {
  return db.prepare(`SELECT * FROM videos WHERE callback_nonce = ?`).get(nonce) as VideoRecord | undefined;
}

export function scriptOf(video: VideoRecord): Script {
  if (video.script_json === null) throw new Error(`Video ${video.id} has no script`);
  return JSON.parse(video.script_json) as Script;
}

const ID_ATTEMPTS = 3;

/**
 * Inserts a `CREATED` video with a fresh Video ID, retrying the ID up to 3 times on a primary
 * key collision (ADR-0004), and logs the creation in `state_log`. Call inside the admission
 * transaction.
 */
export function insertCreatedVideo(
  db: Db,
  clock: Clock,
  random: RandomSource,
  video: { topicId: number; bucket: BucketSlot; structureId: string },
): string {
  const at = clock.now().toISOString();
  for (let attempt = 1; ; attempt++) {
    const id = generateVideoId(random);
    try {
      db.prepare(
        `INSERT INTO videos (id, topic_id, state, state_updated_at, block_no, target_seconds, structure_id, created_at)
         VALUES (?, ?, 'CREATED', ?, ?, ?, ?, ?)`,
      ).run(id, video.topicId, at, video.bucket.blockNo, video.bucket.targetSeconds, video.structureId, at);
    } catch (error) {
      if (isPrimaryKeyCollision(error) && attempt < ID_ATTEMPTS) continue;
      throw error;
    }
    db.prepare(`INSERT INTO state_log (video_id, from_state, to_state, at) VALUES (?, NULL, 'CREATED', ?)`).run(id, at);
    return id;
  }
}

function isPrimaryKeyCollision(error: unknown): boolean {
  return (error as { code?: string }).code === 'SQLITE_CONSTRAINT_PRIMARYKEY';
}

/** Replaces every claim of the video in the caller's transaction (ADR-0002). */
export function replaceClaims(db: Db, videoId: string, claims: readonly Claim[]): void {
  db.prepare(`DELETE FROM claims WHERE video_id = ?`).run(videoId);
  const insert = db.prepare(
    `INSERT INTO claims (video_id, id, type, text, value, unit, metric, period, snapshot_id, source_quote)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const claim of claims) {
    insert.run(
      videoId,
      claim.id,
      claim.type,
      claim.text,
      claim.value,
      claim.unit,
      claim.metric,
      claim.period,
      claim.snapshot_id,
      claim.source_quote,
    );
  }
}

/**
 * Moves a video into a review state with a fresh Callback Nonce, in one transaction, so a
 * crash before the Gate message is sent leaves a review without `tg_message_id` (ADR-0001).
 * Returns the nonce, or null when the CAS lost. The nonce rotates on every Gate send (ADR-0004).
 */
export function enterReview(
  db: Db,
  clock: Clock,
  random: RandomSource,
  transition: { videoId: string; from: VideoState; to: 'SCRIPT_REVIEW' | 'VIDEO_REVIEW' },
): string | null {
  return writeTransaction(db, () => {
    if (!transitionVideoState(db, clock, transition)) return null;
    return assignNonce(db, random, transition.videoId);
  });
}

/** Gives a video already in review a new nonce (and forgets the old message) before a resend. */
export function rotateNonce(db: Db, random: RandomSource, videoId: string): string {
  return writeTransaction(db, () => assignNonce(db, random, videoId));
}

function assignNonce(db: Db, random: RandomSource, videoId: string): string {
  for (let attempt = 1; ; attempt++) {
    const nonce = generateCallbackNonce(random);
    try {
      db.prepare(`UPDATE videos SET callback_nonce = ?, tg_message_id = NULL WHERE id = ?`).run(nonce, videoId);
      return nonce;
    } catch (error) {
      // The partial unique index on callback_nonce rejected a duplicate.
      if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE' && attempt < ID_ATTEMPTS) continue;
      throw error;
    }
  }
}

/**
 * Stores the Telegram message that carries the buttons of `nonce`, only while that nonce is
 * still the video's current one, so a late send never claims a newer message's place.
 */
export function recordSentMessage(db: Db, videoId: string, nonce: string, messageId: number): void {
  db.prepare(`UPDATE videos SET tg_message_id = ? WHERE id = ? AND callback_nonce = ?`).run(messageId, videoId, nonce);
}

export function setColumns(db: Db, videoId: string, columns: Record<string, string | number | null>): void {
  const names = Object.keys(columns);
  for (const name of names) if (!/^[a-z_]+$/.test(name)) throw new Error(`bad column ${name}`);
  db.prepare(`UPDATE videos SET ${names.map((name) => `${name} = @${name}`).join(', ')} WHERE id = @id`).run({
    ...columns,
    id: videoId,
  });
}

/** Stores a redacted, bounded description of the failure on the video (`videos.error`). */
export function recordVideoError(db: Db, log: Logger, videoId: string, error: unknown): void {
  setColumns(db, videoId, { error: log.redact(describeError(error)).slice(0, 2000) });
}

/** Rejections at either gate after which a Topic is blocked (ADR-0009 §1, ADR-0015 §3). */
const REJECTIONS_TO_BLOCK = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Topic consequence of SCRIPT_REJECTED and VIDEO_REJECTED (plan §10.1, ADR-0015 §3): back to
 * ready with `cooldown_until` = now + REJECT_COOLDOWN_DAYS and `reject_count + 1`; blocked on
 * the second rejection at either gate. Call in the transaction of the rejection. Returns the Topic's slug and new status.
 */
export function releaseTopicAfterRejection(
  db: Db,
  clock: Clock,
  topicId: number,
  cooldownDays: number,
): { slug: string; status: 'ready' | 'blocked' } {
  const cooldownUntil = new Date(clock.now().getTime() + cooldownDays * DAY_MS).toISOString();
  return db
    .prepare(
      `UPDATE topics SET reject_count = reject_count + 1, cooldown_until = @cooldownUntil,
         status = CASE WHEN reject_count + 1 >= @block THEN 'blocked' ELSE 'ready' END
       WHERE id = @topicId RETURNING slug, status`,
    )
    .get({ topicId, cooldownUntil, block: REJECTIONS_TO_BLOCK }) as { slug: string; status: 'ready' | 'blocked' };
}

/**
 * Topic consequence of FAILED_LLM (plan §10.1): back to ready with `fail_count + 1`, and
 * blocked after the third failure. Returns the Topic's slug and new status.
 */
export function releaseTopicAfterLlmFailure(db: Db, topicId: number): { slug: string; status: 'ready' | 'blocked' } {
  return db
    .prepare(
      `UPDATE topics SET fail_count = fail_count + 1,
         status = CASE WHEN fail_count + 1 >= 3 THEN 'blocked' ELSE 'ready' END
       WHERE id = ? RETURNING slug, status`,
    )
    .get(topicId) as { slug: string; status: 'ready' | 'blocked' };
}
