import type { SourcePackEntry } from '../verification/layer1.ts';
import type { Db } from './database.ts';

/** The video's Source Pack (`video_snapshots`), in snapshot order. */
export function loadSourcePack(db: Db, videoId: string): SourcePackEntry[] {
  return db
    .prepare(
      `SELECT s.id, s.url, s.text FROM video_snapshots v JOIN source_snapshots s ON s.id = v.snapshot_id
       WHERE v.video_id = ? ORDER BY s.id`,
    )
    .all(videoId) as SourcePackEntry[];
}
