import type { Db } from '../db/database.ts';
import { READY_SOURCES_SQL, snapshotContentHash, type SnapshotContent, type SourceKind, type TopicStatus } from '../db/topics.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { wikipediaArticleOf, wikipediaTitleKey } from '../domain/wikipedia-url.ts';
import type { Clock } from '../ports/clock.ts';
import { WikipediaError, type WikipediaClient } from '../ports/wikipedia.ts';
import { readSourceExcerpt, type DeclaredSource, type DeclaredTopic } from './bank.ts';

/** A Wikipedia article shorter than this is a stub, not a source (operator decision, 19/11/2026). */
export const MIN_WIKIPEDIA_CHARS = 1500;

/** `topics sync` covers the whole bank; `topics refresh <slug>` recaptures one Topic. */
export type TopicsCommand = { kind: 'sync' } | { kind: 'refresh'; slug: string };

export interface TopicsReport {
  topics: TopicReport[];
}

export interface TopicReport {
  slug: string;
  status: TopicStatus;
  /** Every declared source has a current Source Snapshot, the source half of a Ready Topic. */
  sourcesReady: boolean;
  /**
   * Set once, on the sync that finds the Topic gone from YAML. It is kept with its snapshots
   * (ADR-0002) but has no declared sources any more, so it is never picked.
   */
  removedFromYaml?: true;
  sources: SourceReport[];
}

export interface SourceReport {
  url: string;
  kind: SourceKind;
  /**
   * `captured`: a new snapshot was stored and is now current; `unchanged`: the capture is
   * identical to the current snapshot; `restored`: it is identical to an earlier snapshot,
   * which is current again (a revert); `kept`: sync left the current snapshot as it is;
   * `broken`: nothing could be captured, see `problem`.
   */
  outcome: 'captured' | 'unchanged' | 'restored' | 'kept' | 'broken';
  problem?: string;
  /** Advice that does not block readiness, e.g. an excerpt edited since its snapshot. */
  note?: string;
  /** Wikipedia revision of the current snapshot. */
  revision?: string;
}

interface SyncDeps {
  db: Db;
  topicsDir: string;
  wikipedia: WikipediaClient;
  clock: Clock;
}

/** A source of one Topic, as captured from or checked against. */
interface TopicSource {
  topicId: number;
  slug: string;
  source: DeclaredSource;
}

/**
 * `topics sync` (whole bank) and `topics refresh <slug>` (one Topic). YAML owns the
 * editorial fields and the declared sources; the database owns runtime state, which is never
 * written here, and nothing is ever deleted. Sync captures a Source Snapshot only for a
 * declared source that has none; refresh recaptures every source of the Topic. Snapshots are
 * append-only (ADR-0002): an identical capture stores nothing and only becomes current again.
 */
export async function syncTopicBank(deps: SyncDeps, bank: readonly DeclaredTopic[], command: TopicsCommand): Promise<TopicsReport> {
  const inScope = command.kind === 'sync' ? bank : bank.filter((topic) => topic.slug === command.slug);
  const removed = writeTransaction(deps.db, () => {
    for (const topic of inScope) upsertTopic(deps, topic);
    return command.kind === 'sync' ? undeclareRemovedTopics(deps.db, new Set(bank.map((topic) => topic.slug))) : [];
  });

  const reports: TopicReport[] = [];
  for (const topic of inScope) {
    const topicId = topicIdOf(deps.db, topic.slug);
    const sources: SourceReport[] = [];
    for (const source of topic.sources) {
      sources.push(await captureSource(deps, { topicId, slug: topic.slug, source }, command.kind === 'refresh'));
    }
    reports.push({ slug: topic.slug, status: statusOf(deps.db, topicId), sourcesReady: sourcesReady(deps.db, topicId), sources });
  }
  return { topics: [...reports, ...removed] };
}

/**
 * Inserts or updates the Topic's editorial fields and rewrites its declared sources, keeping
 * the current snapshot of every URL still declared. A URL declared again after it was dropped
 * gets its newest snapshot back as current; sync does not refetch it.
 */
function upsertTopic(deps: SyncDeps, topic: DeclaredTopic): void {
  const { db } = deps;
  db.prepare(
    `INSERT INTO topics (slug, title, category, angle_seed, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (slug) DO UPDATE SET title = excluded.title, category = excluded.category, angle_seed = excluded.angle_seed`,
  ).run(topic.slug, topic.title, topic.category, topic.angleSeed, deps.clock.now().toISOString());
  const topicId = topicIdOf(db, topic.slug);
  const current = new Map(
    (db.prepare(`SELECT url, snapshot_id FROM topic_sources WHERE topic_id = ?`).all(topicId) as { url: string; snapshot_id: number | null }[]).map(
      (row) => [row.url, row.snapshot_id],
    ),
  );
  db.prepare(`DELETE FROM topic_sources WHERE topic_id = ?`).run(topicId);
  const newest = db.prepare(`SELECT MAX(id) FROM source_snapshots WHERE topic_id = ? AND url = ?`).pluck();
  const insert = db.prepare(`INSERT INTO topic_sources (topic_id, position, kind, url, snapshot_id) VALUES (?, ?, ?, ?, ?)`);
  for (const source of topic.sources) {
    const snapshotId = current.get(source.url) ?? ((newest.get(topicId, source.url) as number | null) ?? null);
    insert.run(topicId, source.position, source.kind, source.url, snapshotId);
  }
}

/**
 * Topics in the database that YAML no longer declares lose their declared sources, so they
 * are never picked again. They are never deleted (operator decision, 19/11/2026): their
 * snapshots are append-only and may back videos, and an emptied YAML file must not destroy
 * anything. Declaring the slug again brings the Topic back with its runtime state.
 */
function undeclareRemovedTopics(db: Db, declared: ReadonlySet<string>): TopicReport[] {
  const rows = db.prepare(`SELECT id, slug, status FROM topics ORDER BY slug`).all() as { id: number; slug: string; status: TopicStatus }[];
  const reports: TopicReport[] = [];
  for (const row of rows.filter((candidate) => !declared.has(candidate.slug))) {
    if (db.prepare(`DELETE FROM topic_sources WHERE topic_id = ?`).run(row.id).changes === 0) continue;
    reports.push({ slug: row.slug, status: row.status, sourcesReady: false, removedFromYaml: true, sources: [] });
  }
  return reports;
}

async function captureSource(deps: SyncDeps, target: TopicSource, recapture: boolean): Promise<SourceReport> {
  const base = { url: target.source.url, kind: target.source.kind } as const;
  const current = currentSnapshot(deps.db, target);
  if (current !== null && !recapture) {
    const report = { ...base, outcome: 'kept' as const, ...revisionOf(current) };
    // Sync never recaptures, but an excerpt edited since its snapshot deserves a pointer.
    if (target.source.kind === 'excerpt') {
      const excerpt = captureExcerpt(deps.topicsDir, target);
      if (!('problem' in excerpt) && snapshotContentHash(excerpt) !== current.content_hash) {
        return { ...report, note: `the excerpt file changed since its snapshot; run "topics refresh ${target.slug}" to capture it` };
      }
    }
    return report;
  }

  const captured = target.source.kind === 'wikipedia' ? await captureWikipedia(deps.wikipedia, target.source.url) : captureExcerpt(deps.topicsDir, target);
  if ('problem' in captured) return { ...base, outcome: 'broken', problem: captured.problem };

  const hash = snapshotContentHash(captured);
  const { inserted, snapshotId } = writeTransaction(deps.db, () => {
    const result = deps.db
      .prepare(
        `INSERT INTO source_snapshots (topic_id, kind, url, revision, locator, accessed_on, text, content_hash, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (topic_id, url, content_hash) DO NOTHING`,
      )
      .run(target.topicId, target.source.kind, target.source.url, captured.revision, captured.locator, captured.accessedOn, captured.text, hash, deps.clock.now().toISOString());
    const id = deps.db
      .prepare(`SELECT id FROM source_snapshots WHERE topic_id = ? AND url = ? AND content_hash = ?`)
      .pluck()
      .get(target.topicId, target.source.url, hash) as number;
    deps.db.prepare(`UPDATE topic_sources SET snapshot_id = ? WHERE topic_id = ? AND url = ?`).run(id, target.topicId, target.source.url);
    return { inserted: result.changes > 0, snapshotId: id };
  });
  const outcome = inserted ? 'captured' : snapshotId === current?.id ? 'unchanged' : 'restored';
  return { ...base, outcome, ...revisionOf(captured) };
}

async function captureWikipedia(wikipedia: WikipediaClient, url: string): Promise<SnapshotContent | { problem: string }> {
  const requested = wikipediaArticleOf(url);
  if (requested === null) return { problem: 'not a Wikipedia article URL' };
  let article;
  try {
    article = await wikipedia.fetchArticle(url);
  } catch (error) {
    if (error instanceof WikipediaError && error.kind === 'not_found') return { problem: `no such article on Wikipedia; check the URL (${error.message})` };
    if (error instanceof WikipediaError && error.kind === 'network') return { problem: `network error, try again: ${error.message}` };
    return { problem: `Wikipedia fetch failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (wikipediaTitleKey(article.title) !== wikipediaTitleKey(requested.title)) {
    return { problem: `renamed: the article is now "${article.title}" (${article.url}); update the URL in the YAML` };
  }
  const length = article.text.trim().length;
  if (length < MIN_WIKIPEDIA_CHARS) {
    return { problem: `too short: ${length} characters of text (minimum ${MIN_WIKIPEDIA_CHARS})` };
  }
  return { text: article.text, revision: article.revisionId, locator: null, accessedOn: null };
}

function captureExcerpt(topicsDir: string, target: TopicSource): SnapshotContent | { problem: string } {
  const excerpt = readSourceExcerpt(topicsDir, target.slug, target.source);
  if ('problem' in excerpt) return excerpt;
  return { text: excerpt.text, revision: null, locator: excerpt.locator, accessedOn: excerpt.accessedOn };
}

function revisionOf(content: { revision: string | null }): { revision?: string } {
  return content.revision === null ? {} : { revision: content.revision };
}

function topicIdOf(db: Db, slug: string): number {
  return db.prepare(`SELECT id FROM topics WHERE slug = ?`).pluck().get(slug) as number;
}

function statusOf(db: Db, topicId: number): TopicStatus {
  return db.prepare(`SELECT status FROM topics WHERE id = ?`).pluck().get(topicId) as TopicStatus;
}

function currentSnapshot(db: Db, target: TopicSource): { id: number; content_hash: string; revision: string | null } | null {
  const row = db
    .prepare(
      `SELECT s.id, s.content_hash, s.revision FROM topic_sources ts JOIN source_snapshots s ON s.id = ts.snapshot_id
       WHERE ts.topic_id = ? AND ts.url = ?`,
    )
    .get(target.topicId, target.source.url) as { id: number; content_hash: string; revision: string | null } | undefined;
  return row ?? null;
}

/** The source half of a Ready Topic, the same rule admission applies. */
function sourcesReady(db: Db, topicId: number): boolean {
  return db.prepare(`SELECT 1 FROM topics t WHERE t.id = ? AND ${READY_SOURCES_SQL}`).get(topicId) !== undefined;
}
