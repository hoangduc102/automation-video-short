import { createHash } from 'node:crypto';
import type { Db } from '../db/database.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import type { Clock } from '../ports/clock.ts';
import { FIXTURE_SNAPSHOT, FIXTURE_TOPIC } from './fixture.ts';

/**
 * Inserts the fixture Topic and its Source Snapshot, idempotently by slug and content hash.
 * Stands in for `topics sync` (ticket 04) so the walking skeleton has a Ready Topic.
 */
export function seedFixtureTopic(db: Db, clock: Clock): { topicId: number; snapshotId: number } {
  const now = clock.now().toISOString();
  const contentHash = createHash('sha256').update(FIXTURE_SNAPSHOT.text).digest('hex');
  return writeTransaction(db, () => {
    db.prepare(
      `INSERT INTO topics (slug, title, category, angle_seed, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (slug) DO NOTHING`,
    ).run(FIXTURE_TOPIC.slug, FIXTURE_TOPIC.title, FIXTURE_TOPIC.category, FIXTURE_TOPIC.angle_seed, now);
    const topicId = db.prepare(`SELECT id FROM topics WHERE slug = ?`).pluck().get(FIXTURE_TOPIC.slug) as number;
    db.prepare(
      `INSERT INTO source_snapshots (topic_id, kind, url, locator, accessed_on, text, content_hash, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (topic_id, url, content_hash) DO NOTHING`,
    ).run(
      topicId,
      FIXTURE_SNAPSHOT.kind,
      FIXTURE_SNAPSHOT.url,
      FIXTURE_SNAPSHOT.locator,
      FIXTURE_SNAPSHOT.accessed_on,
      FIXTURE_SNAPSHOT.text,
      contentHash,
      now,
    );
    const snapshotId = db
      .prepare(`SELECT id FROM source_snapshots WHERE topic_id = ? AND content_hash = ?`)
      .pluck()
      .get(topicId, contentHash) as number;
    return { topicId, snapshotId };
  });
}
