import type Database from 'better-sqlite3';
import { cannedScript, FIXTURE_SNAPSHOT } from '../src/dev/fixture.ts';
import { snapshotContentHash } from '../src/db/topics.ts';
import type { Script } from '../src/domain/script.ts';
import { writeEveryVideo } from './fakes/fake-writer.ts';
import { buttonsOf, createScenario, type Scenario } from './harness.ts';

/**
 * Builders for the history admission and anti-repetition read: Topics in several categories
 * and videos the pipeline produced earlier. Every Topic's one Source Excerpt is the fixture
 * text, so the fake writer's script (which quotes it) passes Layer 1 for any Topic.
 */
export function addTopic(
  db: Database.Database,
  slug: string,
  category: string,
  fields: { status?: string; cooldownUntil?: string } = {},
): number {
  const now = '2026-11-01T00:00:00.000Z';
  const topicId = Number(
    db
      .prepare(`INSERT INTO topics (slug, title, category, angle_seed, status, cooldown_until, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(slug, `Working title of ${slug}`, category, 'An angle', fields.status ?? 'ready', fields.cooldownUntil ?? null, now)
      .lastInsertRowid,
  );
  const hash = snapshotContentHash({ text: FIXTURE_SNAPSHOT.text, revision: null, locator: 'p1', accessedOn: '2026-11-01' });
  const snapshotId = Number(
    db
      .prepare(
        `INSERT INTO source_snapshots (topic_id, kind, url, locator, accessed_on, text, content_hash, fetched_at)
         VALUES (?, 'excerpt', ?, 'p1', '2026-11-01', ?, ?, ?)`,
      )
      .run(topicId, `https://example.invalid/${slug}`, FIXTURE_SNAPSHOT.text, hash, now).lastInsertRowid,
  );
  db.prepare(`INSERT INTO topic_sources (topic_id, position, kind, url, snapshot_id) VALUES (?, 1, 'excerpt', ?, ?)`).run(
    topicId,
    `https://example.invalid/${slug}`,
    snapshotId,
  );
  return topicId;
}

export interface ExistingVideo {
  topicId: number;
  state: string;
  blockNo?: number;
  targetSeconds?: number;
  publishAt?: string;
  publishedAt?: string;
  /** When Gate 1 approved it (a `state_log` row), for videos past Gate 1. */
  approvedAt?: string;
  angleType?: string;
  structureId?: string;
  componentHash?: string;
  /** Gives the video the fixture script under this title. */
  title?: string;
  /** Gives the video this script. */
  script?: Script;
}

let nextId = 0;

/** Inserts a video the pipeline produced earlier, in any state, its Gate message already sent. */
export function insertVideo(db: Database.Database, video: ExistingVideo): string {
  const id = `existing${String(nextId++).padStart(4, '0')}`;
  const script = video.script ?? (video.title === undefined ? undefined : { ...cannedScript(1, 25), title: video.title });
  db.prepare(
    `INSERT INTO videos (id, topic_id, state, state_updated_at, block_no, target_seconds, publish_at, published_at,
       angle_type, structure_id, component_hash, script_json, tg_message_id, created_at)
     VALUES (?, ?, ?, '2026-11-01T00:00:00.000Z', ?, ?, ?, ?, ?, ?, ?, ?, 1, '2026-11-01T00:00:00.000Z')`,
  ).run(
    id,
    video.topicId,
    video.state,
    video.blockNo ?? 0,
    video.targetSeconds ?? 25,
    video.publishAt ?? null,
    video.publishedAt ?? null,
    video.angleType ?? null,
    video.structureId ?? null,
    video.componentHash ?? null,
    script === undefined ? null : JSON.stringify(script),
  );
  if (video.approvedAt !== undefined) {
    db.prepare(`INSERT INTO state_log (video_id, from_state, to_state, at) VALUES (?, 'SCRIPT_REVIEW', 'SCRIPT_APPROVED', ?)`).run(
      id,
      video.approvedAt,
    );
  }
  return id;
}

/** A scenario with a writable database and a fake writer for every video. */
export async function historyScenario(env: Record<string, string> = {}) {
  const scenario = await createScenario();
  Object.assign(scenario.env, env);
  const db = scenario.openWritableDb();
  const written = writeEveryVideo(scenario.llm);
  return { scenario, db, written };
}

/** The videos this scenario's pipeline admitted (not those `insertVideo` added), oldest first. */
export const newVideos = (scenario: Scenario) =>
  scenario
    .openDb()
    .prepare(
      `SELECT v.id, v.state, v.block_no, v.target_seconds, v.angle_type, v.structure_id, v.script_json, t.slug, t.category
       FROM videos v JOIN topics t ON t.id = v.topic_id
       WHERE v.id NOT LIKE 'existing%' ORDER BY v.created_at, v.rowid`,
    )
    .all() as {
    id: string;
    state: string;
    block_no: number;
    target_seconds: number;
    angle_type: string | null;
    structure_id: string | null;
    script_json: string | null;
    slug: string;
    category: string;
  }[];

/** The latest Gate 1 message sent. */
export const lastGate1 = (scenario: Scenario) => scenario.telegram.messages.filter((message) => /Cổng 1/.test(message.text)).at(-1);

/** Presses Approve on the latest Gate 1 message, then moves the video on to Gate 2 as production would. */
export async function passGate1(scenario: Scenario, db: Database.Database): Promise<void> {
  await scenario.press(buttonsOf(lastGate1(scenario)).named(/Duyệt kịch bản/));
  db.prepare(`UPDATE videos SET state = 'VIDEO_REVIEW', tg_message_id = 1 WHERE state = 'SCRIPT_APPROVED'`).run();
}
