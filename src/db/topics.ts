import type { Db } from './database.ts';

/**
 * SQL condition on a `topics t` row: the Topic declares at least one source in YAML and every
 * declared source has a Source Snapshot (GLOSSARY: Ready Topic, plan §6.2).
 */
export const READY_SOURCES_SQL = `EXISTS (SELECT 1 FROM topic_sources ts WHERE ts.topic_id = t.id)
  AND NOT EXISTS (
    SELECT 1 FROM topic_sources ts WHERE ts.topic_id = t.id
      AND NOT EXISTS (SELECT 1 FROM source_snapshots s WHERE s.topic_id = ts.topic_id AND s.url = ts.url)
  )`;

/**
 * Binds a new video's Source Pack: the newest snapshot of each source the Topic declares now
 * (ADR-0002). Snapshots of a URL removed from YAML are kept for audit but never bound again.
 * Must run inside the transaction that creates the video.
 */
export function bindSourcePack(db: Db, videoId: string, topicId: number): void {
  db.prepare(
    `INSERT INTO video_snapshots (video_id, snapshot_id)
     SELECT ?, MAX(s.id) FROM topic_sources ts
     JOIN source_snapshots s ON s.topic_id = ts.topic_id AND s.url = ts.url
     WHERE ts.topic_id = ? GROUP BY ts.url`,
  ).run(videoId, topicId);
}
