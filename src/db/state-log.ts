import type { VideoState } from '../domain/video-states.ts';
import type { Db } from './database.ts';

/** The note of the most recent `state_log` row that moved the video into `state`; null when none. */
export function lastEntryNote(db: Db, videoId: string, state: VideoState): string | null | undefined {
  const row = db
    .prepare(`SELECT note FROM state_log WHERE video_id = ? AND to_state = ? ORDER BY id DESC LIMIT 1`)
    .get(videoId, state) as { note: string | null } | undefined;
  return row === undefined ? undefined : row.note;
}

/**
 * When the first rollback `from → to` whose note starts with `notePrefix` happened, counting
 * only rows since the video last entered `to` from any other state (an approval or a Retry
 * starts the count again). Null when there is none.
 */
export function firstRollbackSinceEntry(
  db: Db,
  videoId: string,
  rollback: { from: VideoState; to: VideoState; notePrefix: string },
): string | null {
  return db
    .prepare(
      `SELECT MIN(at) FROM state_log
       WHERE video_id = @videoId AND from_state = @from AND to_state = @to AND note LIKE @note
         AND id > COALESCE((SELECT MAX(id) FROM state_log
                            WHERE video_id = @videoId AND to_state = @to AND from_state <> @from), 0)`,
    )
    .pluck()
    .get({ videoId, from: rollback.from, to: rollback.to, note: `${rollback.notePrefix}%` }) as string | null;
}
