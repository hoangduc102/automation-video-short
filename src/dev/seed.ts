import type { Db } from '../db/database.ts';
import { snapshotContentHash } from '../db/topics.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import type { Clock } from '../ports/clock.ts';
import { FIXTURE_SNAPSHOT, FIXTURE_TOPIC } from './fixture.ts';

/**
 * Inserts the fixture Topic, its one declared source and its Source Snapshot, idempotently by
 * slug and content hash. Dev and tests only: gives the walking skeleton and the smoke run a
 * Ready Topic without a Topic bank or network. A later `topics sync` that does not declare it
 * leaves it in place but never picks it again.
 */
export function seedFixtureTopic(db: Db, clock: Clock): { topicId: number; snapshotId: number } {
  const now = clock.now().toISOString();
  const contentHash = snapshotContentHash({
    text: FIXTURE_SNAPSHOT.text,
    revision: null,
    locator: FIXTURE_SNAPSHOT.locator,
    accessedOn: FIXTURE_SNAPSHOT.accessed_on,
  });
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
    // Its one declared source with that snapshot current, as `topics sync` would record it.
    db.prepare(
      `INSERT INTO topic_sources (topic_id, position, kind, url, snapshot_id) VALUES (?, 1, ?, ?, ?)
       ON CONFLICT (topic_id, position) DO UPDATE SET kind = excluded.kind, url = excluded.url, snapshot_id = excluded.snapshot_id`,
    ).run(topicId, FIXTURE_SNAPSHOT.kind, FIXTURE_SNAPSHOT.url, snapshotId);
    return { topicId, snapshotId };
  });
}
