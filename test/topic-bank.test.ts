import { describe, expect, it } from 'vitest';
import { cannedBrief, cannedScript } from '../src/dev/fixture.ts';
import { toGeneratedScript } from '../src/domain/script.ts';
import type { WikipediaArticle } from '../src/ports/wikipedia.ts';
import { createScenario, type Scenario } from './harness.ts';

/** An article long enough to pass the too-short check, with its own revision. */
function article(title: string, revisionId = '1000001', body = 'Decoy pricing is a comparison effect.'): WikipediaArticle {
  return {
    url: `https://en.wikipedia.org/wiki/${title.replaceAll(' ', '_')}`,
    title,
    revisionId,
    text: `${title}. ${body} `.repeat(80),
  };
}

const DECOY = article('Decoy effect');

const decoyTopicYaml = (sources = `    - url: ${DECOY.url}\n`) => `- slug: decoy-effect
  title: Why a third price option sells the second
  category: pricing
  angle_seed: The decoy as a comparison anchor
  sources:
${sources}`;

/** Scripts the fake LLM so the next admitted video cites the given snapshot. */
function scriptLlmFor(scenario: Scenario, snapshotId: number) {
  scenario.llm.respond('brief', { output: cannedBrief() });
  scenario.llm.respond('script', { output: toGeneratedScript(cannedScript(snapshotId, 25)) });
}

const snapshotsOf = (scenario: Scenario, slug: string) =>
  scenario
    .openDb()
    .prepare(
      `SELECT s.id, s.kind, s.url, s.revision, s.locator, s.accessed_on, s.text, s.content_hash
       FROM source_snapshots s JOIN topics t ON t.id = s.topic_id WHERE t.slug = ? ORDER BY s.id`,
    )
    .all(slug) as {
    id: number;
    kind: string;
    url: string;
    revision: string | null;
    locator: string | null;
    accessed_on: string | null;
    text: string;
    content_hash: string;
  }[];

const admittedVideo = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT v.id, t.slug FROM videos v JOIN topics t ON t.id = v.topic_id`).get() as
    | { id: string; slug: string }
    | undefined;

const boundSnapshots = (scenario: Scenario, videoId: string) =>
  scenario.openDb().prepare(`SELECT snapshot_id FROM video_snapshots WHERE video_id = ? ORDER BY snapshot_id`).pluck().all(videoId);

describe('topics sync', () => {
  it('captures a Wikipedia Source Snapshot with its revision and makes the Topic a Ready Topic for the pipeline', async () => {
    const scenario = await createScenario();
    scenario.wikipedia.add(DECOY);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml());

    const outcome = await scenario.topics({ kind: 'sync' });

    expect(outcome.exitCode).toBe(0);
    const [snapshot, ...others] = snapshotsOf(scenario, 'decoy-effect');
    expect(others).toEqual([]);
    expect(snapshot).toMatchObject({ kind: 'wikipedia', url: DECOY.url, revision: '1000001', text: DECOY.text });
    expect(snapshot!.content_hash).toMatch(/^[0-9a-f]{64}$/);

    scriptLlmFor(scenario, snapshot!.id);
    await scenario.runOnce();
    const video = admittedVideo(scenario);
    expect(video?.slug).toBe('decoy-effect');
    expect(boundSnapshots(scenario, video!.id)).toEqual([snapshot!.id]);
  });

  it('turns a Source Excerpt file into a snapshot with its original URL, access date and locator', async () => {
    const scenario = await createScenario();
    const reportUrl = 'https://example.com/annual-report-2025.pdf';
    scenario.wikipedia.add(DECOY);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml(`    - url: ${DECOY.url}\n    - url: ${reportUrl}\n`));
    scenario.writeTopicsFile(
      'sources/decoy-effect/2.md',
      `---\r\nurl: ${reportUrl}\r\naccessed_on: 2026-11-18\r\nlocator: p. 12, "Pricing tiers"\r\n---\r\n\r\nThe premium tier grew 40% after the mid tier was repriced.\r\n`,
    );

    const outcome = await scenario.topics({ kind: 'sync' });

    expect(outcome.exitCode).toBe(0);
    const excerpt = snapshotsOf(scenario, 'decoy-effect').find((snapshot) => snapshot.kind === 'excerpt');
    expect(excerpt).toMatchObject({
      url: reportUrl,
      accessed_on: '2026-11-18',
      locator: 'p. 12, "Pricing tiers"',
      revision: null,
      text: 'The premium tier grew 40% after the mid tier was repriced.',
    });
  });

  it('reports each broken source per URL and never lets its Topic become a Ready Topic', async () => {
    const scenario = await createScenario();
    const stub = { ...article('Price anchoring'), text: 'Price anchoring is a stub.' };
    scenario.wikipedia.add(stub);
    scenario.wikipedia.add(DECOY);
    const renamedFrom = 'https://en.wikipedia.org/wiki/Decoy_pricing';
    scenario.wikipedia.redirect(renamedFrom, DECOY);
    const missingUrl = 'https://en.wikipedia.org/wiki/No_such_article_here';
    const excerptUrl = 'https://example.com/whitepaper';
    scenario.writeTopicsFile(
      'bank.yaml',
      [
        '- slug: anchoring',
        '  title: The first number you see sets the price',
        '  category: cognitive-bias',
        '  sources:',
        `    - url: ${missingUrl}`,
        `    - url: ${stub.url}`,
        `    - url: ${excerptUrl}`,
        '- slug: decoy-renamed',
        '  title: The renamed decoy',
        '  category: pricing',
        '  sources:',
        `    - url: ${DECOY.url}`,
        `    - url: ${renamedFrom}`,
        '',
      ].join('\n'),
    );

    const outcome = await scenario.topics({ kind: 'sync' });

    expect(outcome.exitCode).toBe(65);
    const problems = outcome.report!.topics.flatMap((topic) =>
      topic.sources.filter((source) => source.outcome === 'broken').map((source) => [topic.slug, source.url, source.problem]),
    );
    expect(problems).toEqual([
      ['anchoring', missingUrl, expect.stringContaining('no such article')],
      ['anchoring', stub.url, expect.stringContaining('too short')],
      ['anchoring', excerptUrl, expect.stringContaining('missing excerpt file topics/sources/anchoring/3.md')],
      ['decoy-renamed', renamedFrom, expect.stringContaining('renamed')],
    ]);
    expect(outcome.report!.topics.map((topic) => [topic.slug, topic.sourcesReady])).toEqual([
      ['anchoring', false],
      ['decoy-renamed', false],
    ]);
    // Every broken URL is named in what the operator reads.
    for (const url of [missingUrl, stub.url, excerptUrl, renamedFrom]) {
      expect(scenario.logLines.some((line) => line.includes(url) && line.includes('BROKEN'))).toBe(true);
    }

    await scenario.runOnce();
    expect(admittedVideo(scenario)).toBeUndefined();
  });

  it('is idempotent by slug: YAML updates editorial fields, runtime state stays, captured sources are not refetched', async () => {
    const scenario = await createScenario();
    scenario.wikipedia.add(DECOY);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml());
    await scenario.topics({ kind: 'sync' });
    const [first] = snapshotsOf(scenario, 'decoy-effect');
    const db = scenario.openWritableDb();
    db.prepare(
      `UPDATE topics SET status = 'blocked', fail_count = 2, orphan_count = 1, reject_count = 1,
         cooldown_until = '2026-12-01T00:00:00.000Z', used_at = '2026-11-01T00:00:00.000Z'`,
    ).run();
    const topicId = db.prepare(`SELECT id FROM topics`).pluck().get();
    scenario.wikipedia.requests.length = 0;

    scenario.writeTopicsFile(
      'pricing.yaml',
      decoyTopicYaml().replace('Why a third price option sells the second', 'The decoy that sells the middle plan'),
    );
    const outcome = await scenario.topics({ kind: 'sync' });

    expect(outcome.exitCode).toBe(0);
    expect(scenario.wikipedia.requests).toEqual([]);
    expect(snapshotsOf(scenario, 'decoy-effect')).toEqual([first]);
    expect(scenario.openDb().prepare(`SELECT * FROM topics`).all()).toEqual([
      expect.objectContaining({
        id: topicId,
        slug: 'decoy-effect',
        title: 'The decoy that sells the middle plan',
        category: 'pricing',
        angle_seed: 'The decoy as a comparison anchor',
        status: 'blocked',
        fail_count: 2,
        orphan_count: 1,
        reject_count: 1,
        cooldown_until: '2026-12-01T00:00:00.000Z',
        used_at: '2026-11-01T00:00:00.000Z',
      }),
    ]);
  });

  it('rejects an invalid Topic bank as a whole and writes nothing', async () => {
    const scenario = await createScenario();
    scenario.wikipedia.add(DECOY);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml());
    await scenario.topics({ kind: 'sync' });
    const before = scenario.openDb().prepare(`SELECT * FROM topics`).all();
    scenario.wikipedia.requests.length = 0;

    // A typo in one file must not make the other Topics look deleted, nor half-apply edits.
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml().replace('category: pricing', 'category: edited'));
    scenario.writeTopicsFile(
      'zz-broken.yaml',
      ['- slug: Bad Slug', '  title: x', '  category: pricing', '  sources: []', '- slug: decoy-effect', '  title: dup', '  category: pricing', '  sources:', `    - url: ${DECOY.url}`, ''].join('\n'),
    );
    const outcome = await scenario.topics({ kind: 'sync' });

    expect(outcome.exitCode).toBe(65);
    expect(outcome.report).toBeNull();
    const output = scenario.logLines.join('\n');
    expect(output).toContain('zz-broken.yaml: Topic #1 (Bad Slug): slug:');
    expect(output).toContain('zz-broken.yaml: Topic #1 (Bad Slug): sources:');
    expect(output).toContain('slug "decoy-effect" is already declared in pricing.yaml');
    expect(scenario.wikipedia.requests).toEqual([]);
    expect(scenario.openDb().prepare(`SELECT * FROM topics`).all()).toEqual(before);
  });

  it('never deletes a Topic removed from YAML: it keeps its snapshots and is never picked again', async () => {
    const scenario = await createScenario();
    const anchoring = article('Anchoring effect', '2000001');
    scenario.wikipedia.add(DECOY);
    scenario.wikipedia.add(anchoring);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml());
    scenario.writeTopicsFile(
      'zz-bias.yaml',
      ['- slug: zz-anchoring', '  title: Anchors', '  category: cognitive-bias', '  sources:', `    - url: ${anchoring.url}`, ''].join('\n'),
    );
    await scenario.topics({ kind: 'sync' });
    const [decoySnapshot] = snapshotsOf(scenario, 'decoy-effect');
    scriptLlmFor(scenario, decoySnapshot!.id);
    await scenario.runOnce();
    const video = admittedVideo(scenario)!;
    expect(video.slug).toBe('decoy-effect');
    // The video is later rejected and its Topic returns to ready (Gate 1 does this for real).
    const db = scenario.openWritableDb();
    db.prepare(`UPDATE videos SET state = 'SCRIPT_REJECTED'`).run();
    db.prepare(`UPDATE topics SET status = 'ready'`).run();

    scenario.removeTopicsFile('pricing.yaml');
    scenario.removeTopicsFile('zz-bias.yaml');
    const outcome = await scenario.topics({ kind: 'sync' });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.report!.topics.map((topic) => [topic.slug, topic.removedFromYaml])).toEqual([
      ['decoy-effect', true],
      ['zz-anchoring', true],
    ]);
    // Nothing is deleted: snapshots are append-only, and the video's Source Pack is intact.
    expect(scenario.openDb().prepare(`SELECT slug FROM topics ORDER BY slug`).pluck().all()).toEqual(['decoy-effect', 'zz-anchoring']);
    expect(snapshotsOf(scenario, 'decoy-effect')).toEqual([decoySnapshot]);
    expect(snapshotsOf(scenario, 'zz-anchoring')).toHaveLength(1);
    expect(boundSnapshots(scenario, video.id)).toEqual([decoySnapshot!.id]);

    await scenario.runOnce();
    expect(scenario.openDb().prepare(`SELECT COUNT(*) FROM videos`).pluck().get()).toBe(1);

    // A later sync does not report them again.
    const again = await scenario.topics({ kind: 'sync' });
    expect(again.report!.topics).toEqual([]);
  });

  it('reports an excerpt file that cannot be read as a broken source and still syncs the other sources', async () => {
    const scenario = await createScenario();
    const url = 'https://example.com/report';
    scenario.wikipedia.add(DECOY);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml(`    - url: ${url}\n    - url: ${DECOY.url}\n`));
    // A directory where the excerpt file should be: reading it fails with EISDIR.
    scenario.writeTopicsFile('sources/decoy-effect/1.md/placeholder.txt', 'x');

    const outcome = await scenario.topics({ kind: 'sync' });

    expect(outcome.exitCode).toBe(65);
    expect(outcome.report!.topics[0]!.sources.map((source) => source.outcome)).toEqual(['broken', 'captured']);
    expect(outcome.report!.topics[0]!.sources[0]!.problem).toContain('topics/sources/decoy-effect/1.md');
  });

  it('points at topics refresh when an excerpt file changed after its snapshot, without recapturing', async () => {
    const scenario = await createScenario();
    const url = 'https://example.com/report';
    const excerpt = (text: string) => `---\nurl: ${url}\naccessed_on: 2026-11-18\nlocator: section 2\n---\n${text}\n`;
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml(`    - url: ${url}\n`));
    scenario.writeTopicsFile('sources/decoy-effect/1.md', excerpt('First passage.'));
    await scenario.topics({ kind: 'sync' });

    scenario.writeTopicsFile('sources/decoy-effect/1.md', excerpt('Edited passage.'));
    const outcome = await scenario.topics({ kind: 'sync' });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.report!.topics[0]!.sources[0]).toMatchObject({
      outcome: 'kept',
      note: expect.stringContaining('topics refresh decoy-effect'),
    });
    expect(snapshotsOf(scenario, 'decoy-effect').map((snapshot) => snapshot.text)).toEqual(['First passage.']);
  });
});

describe('topics refresh', () => {
  it('captures a new snapshot for a new revision without altering the old one or the videos bound to it', async () => {
    const scenario = await createScenario();
    scenario.wikipedia.add(DECOY);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml());
    await scenario.topics({ kind: 'sync' });
    const [old] = snapshotsOf(scenario, 'decoy-effect');
    scriptLlmFor(scenario, old!.id);
    await scenario.runOnce();
    const video = admittedVideo(scenario)!;

    scenario.wikipedia.add(article('Decoy effect', '1000002', 'A newer revision of the article.'));
    const outcome = await scenario.topics({ kind: 'refresh', slug: 'decoy-effect' });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.report!.topics[0]!.sources[0]).toMatchObject({ outcome: 'captured', revision: '1000002' });
    const snapshots = snapshotsOf(scenario, 'decoy-effect');
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]).toEqual(old);
    expect(snapshots[1]).toMatchObject({ revision: '1000002' });
    expect(snapshots[1]!.content_hash).not.toBe(old!.content_hash);
    expect(boundSnapshots(scenario, video.id)).toEqual([old!.id]);
  });

  it('binds the newest snapshot of each source the Topic still declares to the next video', async () => {
    const scenario = await createScenario();
    const anchoring = article('Anchoring effect', '2000001');
    scenario.wikipedia.add(DECOY);
    scenario.wikipedia.add(anchoring);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml(`    - url: ${DECOY.url}\n    - url: ${anchoring.url}\n`));
    await scenario.topics({ kind: 'sync' });
    scenario.wikipedia.add(article('Decoy effect', '1000002', 'A newer revision of the article.'));
    await scenario.topics({ kind: 'refresh', slug: 'decoy-effect' });
    // The operator then drops the anchoring source from the Topic.
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml());
    await scenario.topics({ kind: 'sync' });

    const newest = snapshotsOf(scenario, 'decoy-effect').find((snapshot) => snapshot.revision === '1000002')!;
    scriptLlmFor(scenario, newest.id);
    await scenario.runOnce();

    expect(boundSnapshots(scenario, admittedVideo(scenario)!.id)).toEqual([newest.id]);
  });

  it('binds the restored text after a revert to an earlier version, not the reverted one', async () => {
    const scenario = await createScenario();
    const url = 'https://example.com/report';
    const excerpt = (text: string) => `---\nurl: ${url}\naccessed_on: 2026-11-18\nlocator: section 2\n---\n${text}\n`;
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml(`    - url: ${url}\n`));
    scenario.writeTopicsFile('sources/decoy-effect/1.md', excerpt('Original passage.'));
    await scenario.topics({ kind: 'sync' });
    scenario.writeTopicsFile('sources/decoy-effect/1.md', excerpt('Mistaken passage.'));
    await scenario.topics({ kind: 'refresh', slug: 'decoy-effect' });

    scenario.writeTopicsFile('sources/decoy-effect/1.md', excerpt('Original passage.'));
    const outcome = await scenario.topics({ kind: 'refresh', slug: 'decoy-effect' });

    expect(outcome.report!.topics[0]!.sources[0]!.outcome).toBe('restored');
    const snapshots = snapshotsOf(scenario, 'decoy-effect');
    expect(snapshots.map((snapshot) => snapshot.text)).toEqual(['Original passage.', 'Mistaken passage.']);
    scriptLlmFor(scenario, snapshots[0]!.id);
    await scenario.runOnce();
    expect(boundSnapshots(scenario, admittedVideo(scenario)!.id)).toEqual([snapshots[0]!.id]);
  });

  it('records a new revision or corrected excerpt metadata even when the text is unchanged', async () => {
    const scenario = await createScenario();
    const url = 'https://example.com/report';
    const excerpt = (locator: string) => `---\nurl: ${url}\naccessed_on: 2026-11-18\nlocator: ${locator}\n---\nSame passage.\n`;
    scenario.wikipedia.add(DECOY);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml(`    - url: ${DECOY.url}\n    - url: ${url}\n`));
    scenario.writeTopicsFile('sources/decoy-effect/2.md', excerpt('section 2'));
    await scenario.topics({ kind: 'sync' });

    scenario.wikipedia.add({ ...DECOY, revisionId: '1000002' });
    scenario.writeTopicsFile('sources/decoy-effect/2.md', excerpt('section 3, paragraph 1'));
    const outcome = await scenario.topics({ kind: 'refresh', slug: 'decoy-effect' });

    expect(outcome.report!.topics[0]!.sources.map((source) => source.outcome)).toEqual(['captured', 'captured']);
    const snapshots = snapshotsOf(scenario, 'decoy-effect');
    expect(snapshots.map((snapshot) => [snapshot.kind, snapshot.revision, snapshot.locator])).toEqual([
      ['wikipedia', '1000001', null],
      ['excerpt', null, 'section 2'],
      ['wikipedia', '1000002', null],
      ['excerpt', null, 'section 3, paragraph 1'],
    ]);
  });

  it('stores nothing when the source has not changed, and refuses an unknown slug', async () => {
    const scenario = await createScenario();
    scenario.wikipedia.add(DECOY);
    scenario.writeTopicsFile('pricing.yaml', decoyTopicYaml());
    await scenario.topics({ kind: 'sync' });

    const unchanged = await scenario.topics({ kind: 'refresh', slug: 'decoy-effect' });
    const unknown = await scenario.topics({ kind: 'refresh', slug: 'no-such-topic' });

    expect(unchanged.exitCode).toBe(0);
    expect(unchanged.report!.topics[0]!.sources[0]!.outcome).toBe('unchanged');
    expect(snapshotsOf(scenario, 'decoy-effect')).toHaveLength(1);
    expect(unknown.exitCode).toBe(64);
    expect(scenario.logLines.join('\n')).toContain('No Topic with slug "no-such-topic"');
  });
});
