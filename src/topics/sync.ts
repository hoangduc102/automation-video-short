import { createHash } from 'node:crypto';
import type { Db } from '../db/database.ts';
import { READY_SOURCES_SQL } from '../db/topics.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import { wikipediaArticleOf, wikipediaTitleKey } from '../domain/wikipedia-url.ts';
import type { Clock } from '../ports/clock.ts';
import { WikipediaError, type WikipediaClient } from '../ports/wikipedia.ts';
import { readSourceExcerpt, type DeclaredSource, type DeclaredTopic } from './bank.ts';

/** A Wikipedia article shorter than this is a stub, not a source (operator decision, 19/11/2026). */
export const MIN_WIKIPEDIA_CHARS = 1500;

export type TopicsScope = { kind: 'sync' } | { kind: 'refresh'; slug: string };

export interface TopicsReport {
  topics: TopicReport[];
}

export interface TopicReport {
  slug: string;
  /** Runtime status owned by the database (`ready`, `in_use`, `used`, `blocked`). */
  status: string;
  /** Every declared source has a Source Snapshot, the source half of a Ready Topic. */
  sourcesReady: boolean;
  /**
   * Set when the Topic is no longer in YAML: `deleted` when no video referenced it,
   * `retired` when videos do (it is kept, with no declared sources, so it is never picked).
   */
  removed?: 'deleted' | 'retired';
  sources: SourceReport[];
}

export interface SourceReport {
  url: string;
  kind: 'wikipedia' | 'excerpt';
  /**
   * `captured`: a new snapshot was stored; `unchanged`: the capture's content hash matched
   * an existing snapshot of the URL, so nothing was stored; `kept`: a snapshot exists and sync does not recapture; `broken`: no capture.
   */
  outcome: 'captured' | 'unchanged' | 'kept' | 'broken';
  problem?: string;
  /** Advice that does not block readiness, e.g. an excerpt edited since its snapshot. */
  note?: string;
  revision?: string;
}

interface SyncDeps {
  db: Db;
  topicsDir: string;
  wikipedia: WikipediaClient;
  clock: Clock;
}

/**
 * `topics sync` (whole bank) and `topics refresh <slug>` (one Topic). YAML owns the
 * editorial fields and the declared sources; the database owns runtime state, which is never
 * written here. Sync captures a Source Snapshot only for a declared source that has none;
 * refresh recaptures every source of the Topic. Snapshots are append-only (ADR-0002): a
 * capture whose content hash already exists stores nothing.
 */
export async function syncTopicBank(deps: SyncDeps, bank: readonly DeclaredTopic[], scope: TopicsScope): Promise<TopicsReport> {
  const inScope = scope.kind === 'sync' ? bank : bank.filter((topic) => topic.slug === scope.slug);
  const removed = writeTransaction(deps.db, () => {
    for (const topic of inScope) upsertTopic(deps, topic);
    return scope.kind === 'sync' ? removeUndeclaredTopics(deps.db, new Set(bank.map((topic) => topic.slug))) : [];
  });

  const reports: TopicReport[] = [];
  for (const topic of inScope) {
    const topicId = topicIdOf(deps.db, topic.slug);
    const sources: SourceReport[] = [];
    for (const source of topic.sources) {
      sources.push(await captureSource(deps, topicId, topic.slug, source, scope.kind === 'refresh'));
    }
    reports.push({ slug: topic.slug, status: statusOf(deps.db, topicId), sourcesReady: sourcesReady(deps.db, topicId), sources });
  }
  return { topics: [...reports, ...removed] };
}

function upsertTopic(deps: SyncDeps, topic: DeclaredTopic): void {
  const { db } = deps;
  db.prepare(
    `INSERT INTO topics (slug, title, category, angle_seed, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (slug) DO UPDATE SET title = excluded.title, category = excluded.category, angle_seed = excluded.angle_seed`,
  ).run(topic.slug, topic.title, topic.category, topic.angleSeed, deps.clock.now().toISOString());
  const topicId = topicIdOf(db, topic.slug);
  db.prepare(`DELETE FROM topic_sources WHERE topic_id = ?`).run(topicId);
  const insert = db.prepare(`INSERT INTO topic_sources (topic_id, position, kind, url) VALUES (?, ?, ?, ?)`);
  for (const source of topic.sources) insert.run(topicId, source.position, source.kind, source.url);
}

/**
 * Topics in the database but no longer in YAML. One that a video references is never deleted
 * (ADR-0002): it loses its declared sources, so it can never be picked again, and its
 * snapshots stay for audit. One that nothing references is deleted with its snapshots.
 */
function removeUndeclaredTopics(db: Db, declared: ReadonlySet<string>): TopicReport[] {
  const rows = db.prepare(`SELECT id, slug, status FROM topics ORDER BY slug`).all() as { id: number; slug: string; status: string }[];
  const reports: TopicReport[] = [];
  for (const row of rows.filter((candidate) => !declared.has(candidate.slug))) {
    const referenced = db.prepare(`SELECT 1 FROM videos WHERE topic_id = ? LIMIT 1`).get(row.id) !== undefined;
    db.prepare(`DELETE FROM topic_sources WHERE topic_id = ?`).run(row.id);
    if (!referenced) {
      db.prepare(`DELETE FROM source_snapshots WHERE topic_id = ?`).run(row.id);
      db.prepare(`DELETE FROM topics WHERE id = ?`).run(row.id);
    }
    reports.push({ slug: row.slug, status: row.status, sourcesReady: false, removed: referenced ? 'retired' : 'deleted', sources: [] });
  }
  return reports;
}

interface Capture {
  text: string;
  revision: string | null;
  locator: string | null;
  accessedOn: string | null;
}

async function captureSource(deps: SyncDeps, topicId: number, slug: string, source: DeclaredSource, recapture: boolean): Promise<SourceReport> {
  const base = { url: source.url, kind: source.kind } as const;
  const newest = newestSnapshot(deps.db, topicId, source.url);
  if (newest !== undefined && !recapture) {
    // Sync never recaptures, but an excerpt edited since its snapshot deserves a pointer.
    if (source.kind === 'excerpt') {
      const excerpt = readSourceExcerpt(deps.topicsDir, slug, source);
      if (!('problem' in excerpt) && contentHash(excerpt.text) !== newest.content_hash) {
        return { ...base, outcome: 'kept', note: `the excerpt file changed since its snapshot; run "topics refresh ${slug}" to capture it` };
      }
    }
    return { ...base, outcome: 'kept' };
  }

  const captured = source.kind === 'wikipedia' ? await captureWikipedia(deps.wikipedia, source.url) : captureExcerpt(deps.topicsDir, slug, source);
  if ('problem' in captured) return { ...base, outcome: 'broken', problem: captured.problem };

  const hash = contentHash(captured.text);
  const inserted = writeTransaction(deps.db, () =>
    deps.db
      .prepare(
        `INSERT INTO source_snapshots (topic_id, kind, url, revision, locator, accessed_on, text, content_hash, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (topic_id, url, content_hash) DO NOTHING`,
      )
      .run(topicId, source.kind, source.url, captured.revision, captured.locator, captured.accessedOn, captured.text, hash, deps.clock.now().toISOString()),
  );
  return {
    ...base,
    outcome: inserted.changes > 0 ? 'captured' : 'unchanged',
    ...(captured.revision === null ? {} : { revision: captured.revision }),
  };
}

async function captureWikipedia(wikipedia: WikipediaClient, url: string): Promise<Capture | { problem: string }> {
  const requested = wikipediaArticleOf(url);
  if (requested === null) return { problem: 'not a Wikipedia article URL' };
  let article;
  try {
    article = await wikipedia.fetchArticle(url);
  } catch (error) {
    if (error instanceof WikipediaError && error.kind === 'not_found') return { problem: 'not found on Wikipedia (404); check the URL' };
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

function captureExcerpt(topicsDir: string, slug: string, source: DeclaredSource): Capture | { problem: string } {
  const excerpt = readSourceExcerpt(topicsDir, slug, source);
  if ('problem' in excerpt) return excerpt;
  return { text: excerpt.text, revision: null, locator: excerpt.locator, accessedOn: excerpt.accessedOn };
}

function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function topicIdOf(db: Db, slug: string): number {
  return db.prepare(`SELECT id FROM topics WHERE slug = ?`).pluck().get(slug) as number;
}

function statusOf(db: Db, topicId: number): string {
  return db.prepare(`SELECT status FROM topics WHERE id = ?`).pluck().get(topicId) as string;
}

function newestSnapshot(db: Db, topicId: number, url: string): { content_hash: string } | undefined {
  return db
    .prepare(`SELECT content_hash FROM source_snapshots WHERE topic_id = ? AND url = ? ORDER BY id DESC LIMIT 1`)
    .get(topicId, url) as { content_hash: string } | undefined;
}

/** The source half of a Ready Topic, the same rule admission applies. */
function sourcesReady(db: Db, topicId: number): boolean {
  return db.prepare(`SELECT 1 FROM topics t WHERE t.id = ? AND ${READY_SOURCES_SQL}`).get(topicId) !== undefined;
}
