import type Database from 'better-sqlite3';
import { writeTransaction } from './write-transaction.ts';

/**
 * Migration 1 is the schema of docs/plan-v3.md §11 as written (it consolidates ADR-0002,
 * 0004, 0009, 0010, 0011, 0014, 0015 and 0018). `videos.state` deliberately has no CHECK:
 * transitions are enforced by the tested table in `domain/video-states.ts`. `yt_cache` is
 * not created until competitor research is enabled (plan §6.3).
 */
const SCHEMA_V1 = `
CREATE TABLE topics (
  id INTEGER PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  category TEXT,
  angle_seed TEXT,
  status TEXT NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready','in_use','used','blocked')),
  fail_count INTEGER NOT NULL DEFAULT 0,
  orphan_count INTEGER NOT NULL DEFAULT 0,
  reject_count INTEGER NOT NULL DEFAULT 0,
  cooldown_until TEXT,
  created_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE videos (
  id TEXT PRIMARY KEY,
  topic_id INTEGER REFERENCES topics(id),
  state TEXT NOT NULL,
  state_updated_at TEXT NOT NULL,
  block_no INTEGER NOT NULL,
  target_seconds INTEGER NOT NULL,
  angle_type TEXT, structure_id TEXT, component_hash TEXT,
  brief_json TEXT,
  script_json TEXT,
  script_original_json TEXT,
  script_version INTEGER NOT NULL DEFAULT 1,
  edit_sheet_message_ids_json TEXT,
  edit_count INTEGER NOT NULL DEFAULT 0,
  edit_ratio REAL, edit_words_ratio REAL,
  aux_edited_fields_count INTEGER,
  llm_model TEXT, verifier_llm_model TEXT,
  tts_provider TEXT, tts_chars INTEGER,
  tts_attempts INTEGER NOT NULL DEFAULT 0,
  render_attempts INTEGER NOT NULL DEFAULT 0,
  tts_rate_pct REAL, pause_total_ms INTEGER, duration_ms INTEGER,
  render_seconds INTEGER, file_bytes INTEGER,
  tg_message_id INTEGER,
  callback_nonce TEXT,
  review_expires_at TEXT, reminder_sent_at TEXT,
  privacy_requested TEXT, publish_at TEXT,
  upload_session_uri TEXT,
  upload_attempts INTEGER NOT NULL DEFAULT 0,
  youtube_video_id TEXT, published_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_videos_state ON videos(state);
CREATE UNIQUE INDEX idx_videos_nonce ON videos(callback_nonce)
  WHERE callback_nonce IS NOT NULL;
CREATE UNIQUE INDEX idx_videos_publish_at ON videos(publish_at)
  WHERE publish_at IS NOT NULL;
CREATE UNIQUE INDEX idx_videos_youtube_id ON videos(youtube_video_id)
  WHERE youtube_video_id IS NOT NULL;

CREATE TABLE state_log (
  id INTEGER PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id),
  from_state TEXT, to_state TEXT NOT NULL,
  at TEXT NOT NULL, note TEXT
);

CREATE TABLE source_snapshots (
  id INTEGER PRIMARY KEY,
  topic_id INTEGER NOT NULL REFERENCES topics(id),
  kind TEXT NOT NULL CHECK (kind IN ('wikipedia','excerpt')),
  url TEXT NOT NULL,
  revision TEXT,
  locator TEXT,
  accessed_on TEXT,
  text TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  UNIQUE (topic_id, url, content_hash)
);

CREATE TABLE video_snapshots (
  video_id TEXT NOT NULL REFERENCES videos(id),
  snapshot_id INTEGER NOT NULL REFERENCES source_snapshots(id),
  PRIMARY KEY (video_id, snapshot_id)
);

CREATE TABLE claims (
  video_id TEXT NOT NULL REFERENCES videos(id),
  id TEXT NOT NULL,
  type TEXT NOT NULL, text TEXT NOT NULL,
  value REAL, unit TEXT, metric TEXT, period TEXT,
  snapshot_id INTEGER NOT NULL REFERENCES source_snapshots(id),
  source_quote TEXT NOT NULL,
  check1_ok INTEGER, check2_ok INTEGER, check2_note TEXT,
  PRIMARY KEY (video_id, id)
);

CREATE TABLE llm_calls (
  id INTEGER PRIMARY KEY,
  video_id TEXT REFERENCES videos(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('brief','script','verify','policy')),
  provider TEXT NOT NULL, model TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER, latency_ms INTEGER,
  ok INTEGER NOT NULL, error TEXT,
  at TEXT NOT NULL
);

CREATE TABLE script_edits (
  id INTEGER PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id),
  version INTEGER NOT NULL,
  at TEXT NOT NULL,
  changed_fields_json TEXT NOT NULL,
  before_json TEXT NOT NULL, after_json TEXT NOT NULL
);

CREATE TABLE usage_counters (
  period TEXT NOT NULL,
  name TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (period, name)
);

CREATE TABLE video_metric_snapshots (
  video_id TEXT NOT NULL REFERENCES videos(id),
  age_days INTEGER NOT NULL,
  views INTEGER, engaged_views INTEGER,
  avg_view_duration REAL, avg_view_pct REAL,
  likes INTEGER, shares INTEGER, subs_gained INTEGER,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (video_id, age_days)
);

CREATE TABLE corrections (
  id INTEGER PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id),
  claim_id TEXT,
  found_at TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('minor','severe')),
  action TEXT NOT NULL CHECK (action IN ('corrected_in_place','withdrawn')),
  note TEXT
);

CREATE TABLE heartbeat (
  name TEXT PRIMARY KEY,
  last_seen TEXT NOT NULL
);
`;

/**
 * Migration 2 adds `topic_sources`: the sources each Topic declares in `topics/*.yaml`, owned
 * by YAML and rewritten by `topics sync` (ticket 04, operator decisions of 19/11/2026).
 * `snapshot_id` is the source's current snapshot, the result of its latest capture, even when
 * that capture matched an older snapshot (a revert). A Ready Topic declares at least one source
 * and every declared source has a current snapshot; a new video binds those. Existing snapshots
 * are backfilled as declared sources (current = newest) so a database seeded before this
 * migration keeps its Ready Topics.
 */
const SCHEMA_V2 = `
CREATE TABLE topic_sources (
  topic_id INTEGER NOT NULL REFERENCES topics(id),
  position INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('wikipedia','excerpt')),
  url TEXT NOT NULL,
  snapshot_id INTEGER REFERENCES source_snapshots(id),
  PRIMARY KEY (topic_id, position),
  UNIQUE (topic_id, url)
);

INSERT INTO topic_sources (topic_id, position, kind, url, snapshot_id)
SELECT per_url.topic_id,
       ROW_NUMBER() OVER (PARTITION BY per_url.topic_id ORDER BY per_url.first_id),
       first_snapshot.kind, per_url.url, per_url.newest_id
FROM (
  SELECT topic_id, url, MIN(id) AS first_id, MAX(id) AS newest_id
  FROM source_snapshots GROUP BY topic_id, url
) per_url
JOIN source_snapshots first_snapshot ON first_snapshot.id = per_url.first_id;
`;

/** Ordered schema migrations; `PRAGMA user_version` records how many have been applied. */
const MIGRATIONS: readonly string[] = [SCHEMA_V1, SCHEMA_V2];

/**
 * Applies every pending migration, each in its own write transaction (`BEGIN IMMEDIATE`, with
 * bounded SQLITE_BUSY retries) so two processes starting together cannot apply the same one
 * twice. Safe to call on every start.
 */
export function migrate(db: Database.Database): void {
  const found = currentVersion(db);
  if (found > MIGRATIONS.length) {
    // A newer build migrated this file; running older code against it could corrupt it.
    throw new Error(
      `Database schema version ${found} is newer than this build (${MIGRATIONS.length}); update the code before running`,
    );
  }
  for (let version = currentVersion(db); version < MIGRATIONS.length; version = currentVersion(db)) {
    writeTransaction(db, () => {
      // Re-read inside the write lock: the other process may have migrated meanwhile.
      if (currentVersion(db) !== version) return;
      db.exec(MIGRATIONS[version]!);
      db.pragma(`user_version = ${version + 1}`);
    });
  }
}

function currentVersion(db: Database.Database): number {
  return db.pragma('user_version', { simple: true }) as number;
}
