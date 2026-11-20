import { componentHash } from '../domain/anti-repetition.ts';
import type { Brief, Script } from '../domain/script.ts';
import { AFTER_GATE1_STATES, sqlStates } from '../domain/video-states.ts';
import type { Db } from './database.ts';

/** What anti-repetition compares a new video against. */
export interface RecentVideo {
  id: string;
  /** In `SCRIPT_REVIEW` now, rather than past Gate 1. */
  inReview: boolean;
  title: string | null;
  /** Topic category; null for a Topic declared without one. */
  category: string | null;
  angleType: string | null;
  structureId: string | null;
  componentHash: string | null;
  brief: Brief | null;
  script: Script | null;
}

interface Row {
  id: string;
  category: string | null;
  angle_type: string | null;
  structure_id: string | null;
  component_hash: string | null;
  brief_json: string | null;
  script_json: string | null;
}

/**
 * The anti-repetition context of ADR-0009 §1, most recent first: every video in
 * `SCRIPT_REVIEW` (it is published after the others), then the `limit` most recent videos
 * past Gate 1 (`AFTER_GATE1_STATES`) in publish order. Videos with a publish time
 * (`publish_at`, else `published_at`) are ordered by it; videos without one yet will take a
 * later free slot, so they count as newer than all of those and are ordered by their latest
 * Gate 1 approval (operator decision, 2026-11-20). The first entry is "the previous video".
 * `excludeVideoId` leaves out the video being compared.
 */
export function recentVideos(db: Db, options: { limit: number; excludeVideoId?: string }): RecentVideo[] {
  const exclude = options.excludeVideoId ?? '';
  const columns = `v.id, t.category, v.angle_type, v.structure_id, v.component_hash, v.brief_json, v.script_json`;
  const inReview = db
    .prepare(
      `SELECT ${columns} FROM videos v LEFT JOIN topics t ON t.id = v.topic_id
       WHERE v.state = 'SCRIPT_REVIEW' AND v.id <> ? ORDER BY v.state_updated_at DESC, v.rowid DESC`,
    )
    .all(exclude) as Row[];
  const afterGate1 = db
    .prepare(
      `SELECT ${columns},
         COALESCE(v.publish_at, v.published_at) AS publish_time,
         (SELECT MAX(l.at) FROM state_log l
          WHERE l.video_id = v.id AND l.from_state = 'SCRIPT_REVIEW' AND l.to_state = 'SCRIPT_APPROVED') AS approved_at
       FROM videos v LEFT JOIN topics t ON t.id = v.topic_id
       WHERE v.state IN (${sqlStates(AFTER_GATE1_STATES)}) AND v.id <> ?
       ORDER BY publish_time IS NULL DESC, julianday(COALESCE(publish_time, approved_at)) DESC, v.rowid DESC
       LIMIT ?`,
    )
    .all(exclude, options.limit) as Row[];
  return [...inReview.map((row) => toRecent(row, true)), ...afterGate1.map((row) => toRecent(row, false))];
}

function toRecent(row: Row, inReview: boolean): RecentVideo {
  const script = row.script_json === null ? null : (JSON.parse(row.script_json) as Script);
  return {
    id: row.id,
    inReview,
    title: script?.title ?? null,
    category: row.category,
    angleType: row.angle_type ?? script?.angle_type ?? null,
    structureId: row.structure_id ?? script?.structure_id ?? null,
    // Videos scripted before `component_hash` was stored get it from their script.
    componentHash: row.component_hash ?? (script === null ? null : componentHash(script)),
    brief: row.brief_json === null ? null : (JSON.parse(row.brief_json) as Brief),
    script,
  };
}
