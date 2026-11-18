import type { Db } from '../db/database.ts';
import { insertCreatedVideo } from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import type { Clock } from '../ports/clock.ts';
import type { RandomSource } from '../ports/random.ts';

/** States of the scripting phase: at most one video may be in them (story 14). */
const SCRIPTING_STATES = ['CREATED', 'BRIEF_READY', 'SCRIPT_DRAFTED', 'SCRIPT_VERIFIED', 'SCRIPT_REVIEW'];

/**
 * Admits one new video, in one `BEGIN IMMEDIATE` transaction (spec: Run Lock and pipeline
 * run order). Walking-skeleton version: only the single-draft rule, the first Topic that is
 * ready with a snapshot, and the first Duration Bucket in block 0. WIP and Weekly Commitment
 * checks, weighted Topic choice and Permuted Blocks replace this in ticket 09.
 */
export function admitVideo(
  db: Db,
  clock: Clock,
  random: RandomSource,
  options: { durationBuckets: readonly number[] },
): { videoId: string; topicId: number } | null {
  const now = clock.now().toISOString();
  return writeTransaction(db, () => {
    const placeholders = SCRIPTING_STATES.map(() => '?').join(', ');
    const drafting = db.prepare(`SELECT 1 FROM videos WHERE state IN (${placeholders}) LIMIT 1`).get(...SCRIPTING_STATES);
    if (drafting) return null;

    const topicId = db
      .prepare(
        `SELECT t.id FROM topics t
         WHERE t.status = 'ready' AND (t.cooldown_until IS NULL OR t.cooldown_until <= ?)
           AND EXISTS (SELECT 1 FROM source_snapshots s WHERE s.topic_id = t.id)
         ORDER BY t.id LIMIT 1`,
      )
      .pluck()
      .get(now) as number | undefined;
    if (topicId === undefined) return null;

    const videoId = insertCreatedVideo(db, clock, random, {
      topicId,
      blockNo: 0,
      targetSeconds: options.durationBuckets[0]!,
    });
    db.prepare(`UPDATE topics SET status = 'in_use' WHERE id = ?`).run(topicId);
    // The Source Pack: the newest snapshot of each source URL of the Topic (ADR-0002).
    db.prepare(
      `INSERT INTO video_snapshots (video_id, snapshot_id)
       SELECT ?, MAX(id) FROM source_snapshots WHERE topic_id = ? GROUP BY url`,
    ).run(videoId, topicId);
    return { videoId, topicId };
  });
}
