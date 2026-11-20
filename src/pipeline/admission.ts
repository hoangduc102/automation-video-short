import type { PipelineConfig } from '../config/config.ts';
import type { Db } from '../db/database.ts';
import { recentVideos, type RecentVideo } from '../db/recent-videos.ts';
import { bindSourcePack, READY_SOURCES_SQL } from '../db/topics.ts';
import { insertCreatedVideo } from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { STRUCTURE_TEMPLATES } from '../domain/anti-repetition.ts';
import type { BucketSlot } from '../domain/duration-bucket.ts';
import { pickUniform, pickWeighted, randomBelow } from '../domain/random-choice.ts';
import { weekOf } from '../domain/time-zone.ts';
import {
  SCRIPTING_STATES,
  sqlStates,
  TERMINAL_STATES,
  UNPUBLISHED_TERMINAL_STATES,
} from '../domain/video-states.ts';
import type { Clock } from '../ports/clock.ts';
import type { RandomSource } from '../ports/random.ts';

/** The configuration admission reads (ADR-0009 §1–2, ADR-0011 §2). */
export interface AdmissionRules {
  warmupMode: boolean;
  maxInFlight: number;
  weeklyTarget: number;
  publishTimezone: string;
  durationBuckets: readonly number[];
  categoryWeights: Readonly<Record<string, number>>;
}

export function admissionRules(config: PipelineConfig): AdmissionRules {
  return {
    warmupMode: config.ops.warmupMode,
    maxInFlight: config.ops.maxInFlight,
    weeklyTarget: config.ops.weeklyTarget,
    publishTimezone: config.time.publishTimezone,
    durationBuckets: config.ops.durationBuckets,
    categoryWeights: config.ops.categoryWeights,
  };
}

/** Why no video is admitted now. */
export type AdmissionRefusal = 'scripting' | 'in_flight' | 'weekly' | 'no_topic';

/**
 * The run report's line for a refusal. A draft already in the scripting phase is the normal
 * case between runs and gets none.
 */
export const ADMISSION_REFUSAL_NOTES: Readonly<Record<Exclude<AdmissionRefusal, 'scripting'>, string>> = {
  in_flight: 'Không nhận video mới: số video in-flight đã chạm MAX_IN_FLIGHT',
  weekly: 'Không nhận video mới: tuần này đã đủ WEEKLY_TARGET',
  no_topic: 'Không nhận video mới: không còn Ready Topic nào ngoài danh mục của video trước',
};

export interface Admitted {
  videoId: string;
  topicId: number;
}

/**
 * Admits one new video in one `BEGIN IMMEDIATE` transaction (ADR-0009 §1): the WIP, In-Flight
 * and Weekly Commitment checks, the weighted Topic choice, the Permuted Block bucket, the
 * Structure Template, the `CREATED` insert and the Source Pack. Returns why nothing was
 * admitted instead when a rule says no.
 */
export function admitVideo(db: Db, clock: Clock, random: RandomSource, rules: AdmissionRules): Admitted | AdmissionRefusal {
  return writeTransaction(db, () => {
    const decision = decide(db, rules, clock.now());
    if (typeof decision === 'string') return decision;
    const { previous, candidates } = decision;

    const topicIds = pickWeighted(random, candidates.map(({ topicIds, weight }) => ({ item: topicIds, weight })));
    const topicId = pickUniform(random, topicIds);
    const bucket = assignBucket(db, random, rules.durationBuckets);
    const structures = STRUCTURE_TEMPLATES.filter((template) => template.id !== previous?.structureId);
    const videoId = insertCreatedVideo(db, clock, random, {
      topicId,
      bucket,
      structureId: pickUniform(random, structures).id,
    });
    db.prepare(`UPDATE topics SET status = 'in_use' WHERE id = ?`).run(topicId);
    bindSourcePack(db, videoId, topicId);
    return { videoId, topicId };
  });
}

/**
 * Why admission would admit nothing now, or null when it would admit a video. The run checks
 * this before spending LLM requests on the startup health check; `admitVideo` decides again
 * inside its transaction.
 */
export function admissionRefusal(db: Db, clock: Clock, rules: AdmissionRules): AdmissionRefusal | null {
  const decision = decide(db, rules, clock.now());
  return typeof decision === 'string' ? decision : null;
}

/** The rules' verdict: a refusal, or the previous video and the Topics a new video may use. */
function decide(
  db: Db,
  rules: AdmissionRules,
  now: Date,
): AdmissionRefusal | { previous: RecentVideo | undefined; candidates: CategoryCandidates[] } {
  const refusal = limitRefusal(db, rules, now);
  if (refusal !== null) return refusal;
  const previous = recentVideos(db, { limit: 1 })[0];
  const candidates = topicCandidates(db, rules, now, previous?.category ?? null);
  return candidates.length === 0 ? 'no_topic' : { previous, candidates };
}

function count(db: Db, sql: string, ...params: unknown[]): number {
  return db.prepare(sql).pluck().get(...params) as number;
}

/** The WIP, In-Flight and Weekly Commitment rules of ADR-0009 §1–2. */
function limitRefusal(db: Db, rules: AdmissionRules, now: Date): AdmissionRefusal | null {
  if (count(db, `SELECT COUNT(*) FROM videos WHERE state IN (${sqlStates(SCRIPTING_STATES)})`) > 0) return 'scripting';

  const maxInFlight = rules.warmupMode ? 1 : rules.maxInFlight;
  const inFlight = count(db, `SELECT COUNT(*) FROM videos WHERE state NOT IN (${sqlStates(TERMINAL_STATES)})`);
  if (inFlight >= maxInFlight) return 'in_flight';

  // committed(current week) + in-flight videos without a publish time < WEEKLY_TARGET.
  const week = weekOf(now, rules.publishTimezone);
  const committed = count(
    db,
    `SELECT COUNT(*) FROM videos
     WHERE state NOT IN (${sqlStates(UNPUBLISHED_TERMINAL_STATES)})
       AND julianday(COALESCE(publish_at, published_at)) >= julianday(?)
       AND julianday(COALESCE(publish_at, published_at)) < julianday(?)`,
    week.start.toISOString(),
    week.end.toISOString(),
  );
  const unscheduled = count(
    db,
    `SELECT COUNT(*) FROM videos
     WHERE state NOT IN (${sqlStates(TERMINAL_STATES)}) AND publish_at IS NULL AND published_at IS NULL`,
  );
  return committed + unscheduled >= rules.weeklyTarget ? 'weekly' : null;
}

interface CategoryCandidates {
  category: string | null;
  topicIds: number[];
  weight: number;
}

/**
 * Ready Topics grouped by category (status `ready`, no running cooldown, every source
 * snapshotted), without the previous video's category and without weight-0 categories.
 */
function topicCandidates(db: Db, rules: AdmissionRules, now: Date, previousCategory: string | null): CategoryCandidates[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.category FROM topics t
       WHERE t.status = 'ready' AND (t.cooldown_until IS NULL OR julianday(t.cooldown_until) <= julianday(?))
         AND ${READY_SOURCES_SQL}
       ORDER BY t.category, t.id`,
    )
    .all(now.toISOString()) as { id: number; category: string | null }[];
  const byCategory = new Map<string | null, number[]>();
  for (const row of rows) {
    if (row.category === previousCategory) continue;
    byCategory.set(row.category, [...(byCategory.get(row.category) ?? []), row.id]);
  }
  return [...byCategory]
    .map(([category, topicIds]) => ({ category, topicIds, weight: weightOf(rules, category) }))
    .filter((candidate) => candidate.weight > 0);
}

function weightOf(rules: AdmissionRules, category: string | null): number {
  return category !== null && Object.hasOwn(rules.categoryWeights, category) ? rules.categoryWeights[category]! : 1;
}

/**
 * Permuted Block allocation (ADR-0011 §2). A block holds one slot per Duration Bucket; a slot
 * is taken by a video in its block that is in flight or published, and returned when the
 * video ends unpublished. The new video takes a uniformly random free slot of the lowest block
 * with one (operator decision, 2026-11-20), else opens the next block. Drawing the free slots
 * one at a time at random yields a uniformly random permutation of each block.
 */
function assignBucket(db: Db, random: RandomSource, buckets: readonly number[]): BucketSlot {
  const taken = db
    .prepare(`SELECT block_no, target_seconds FROM videos WHERE state NOT IN (${sqlStates(UNPUBLISHED_TERMINAL_STATES)})`)
    .all() as { block_no: number; target_seconds: number }[];
  const lastBlock = (db.prepare(`SELECT MAX(block_no) FROM videos`).pluck().get() as number | null) ?? -1;
  for (let blockNo = 0; blockNo <= lastBlock; blockNo++) {
    const used = new Set(taken.filter((row) => row.block_no === blockNo).map((row) => row.target_seconds));
    const free = buckets.filter((bucket) => !used.has(bucket));
    if (free.length > 0) return { blockNo, targetSeconds: free[randomBelow(random, free.length)]! };
  }
  return { blockNo: lastBlock + 1, targetSeconds: pickUniform(random, buckets) };
}
