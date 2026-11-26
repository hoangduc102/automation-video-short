import { createHash } from 'node:crypto';
import type { Db } from './database.ts';

/** `topics.status`, runtime state owned by the database (ADR-0002, plan §10.1). */
export type TopicStatus = 'ready' | 'in_use' | 'used' | 'blocked';

/** `source_snapshots.kind` and `topic_sources.kind` (ADR-0016). */
export type SourceKind = 'wikipedia' | 'excerpt';

/**
 * SQL condition on a `topics t` row: the Topic declares at least one source in YAML and every
 * declared source has a current Source Snapshot (GLOSSARY: Ready Topic, plan §6.2). This is
 * the source half of readiness; `topics.status` and the cooldown are the other half, so a
 * Topic with broken sources can still have status `ready` and is never picked.
 */
export const READY_SOURCES_SQL = `EXISTS (SELECT 1 FROM topic_sources ts WHERE ts.topic_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM topic_sources ts WHERE ts.topic_id = t.id AND ts.snapshot_id IS NULL)`;

/** The Topic Category of a Topic (plan §6.1). */
export function topicCategory(db: Db, topicId: number): string {
  const category = db.prepare(`SELECT category FROM topics WHERE id = ?`).pluck().get(topicId) as string | undefined;
  if (category === undefined) throw new Error(`Topic ${topicId} not found`);
  return category;
}

/**
 * Binds a new video's Source Pack: the current snapshot of each source the Topic declares now
 * (ADR-0002). Snapshots of a URL removed from YAML are kept for audit but never bound again.
 * Must run inside the transaction that creates the video.
 */
export function bindSourcePack(db: Db, videoId: string, topicId: number): void {
  db.prepare(
    `INSERT INTO video_snapshots (video_id, snapshot_id)
     SELECT ?, snapshot_id FROM topic_sources WHERE topic_id = ? AND snapshot_id IS NOT NULL`,
  ).run(videoId, topicId);
}

export interface SnapshotContent {
  text: string;
  /** Wikipedia revision ID; null for a Source Excerpt. */
  revision: string | null;
  /** Source Excerpt page or section; null for Wikipedia. */
  locator: string | null;
  /** Source Excerpt access date; null for Wikipedia. */
  accessedOn: string | null;
}

/**
 * `source_snapshots.content_hash`: SHA-256 over everything a snapshot records about its
 * source, so a new revision with the same text or a corrected excerpt locator is a new
 * snapshot, while an identical capture is not (operator decision, 19/11/2026).
 */
export function snapshotContentHash(content: SnapshotContent): string {
  const canonical = JSON.stringify([content.text, content.revision, content.locator, content.accessedOn]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
