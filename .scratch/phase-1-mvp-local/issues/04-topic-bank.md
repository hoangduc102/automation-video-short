# 04: Topic bank and Source Snapshots

**What to build:** The operator curates Topics in YAML with Source Excerpts, runs `topics sync` and `topics refresh <slug>`, and the pipeline picks real Ready Topics instead of the fixture. Wikipedia sources are captured through the real Wikipedia REST adapter with revision IDs (ADR-0016).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 1-10.

- [x] `topics sync` upserts Topics idempotently by explicit `slug`; YAML owns editorial fields, the database owns runtime state; referenced Topics are never deleted.
- [x] Wikipedia sources get immutable, content-hashed Source Snapshots with revision ID; Source Excerpt files become snapshots with URL, access date, and locator.
- [x] Each broken source (404, renamed, too short, missing excerpt file) is reported per URL and the Topic does not become a Ready Topic.
- [x] `topics refresh <slug>` captures new snapshots without altering existing ones.
- [x] New videos bind the Topic's latest snapshots through `video_snapshots`.
- [x] Scenario tests with a fake WikipediaClient; one opt-in contract test against the real Wikipedia API.

## Comments

### 2026-11-19: closed

**Commits:** 3829ad9 (topic bank sync and refresh), 0b5b7ad (review fixes). The base is bb49a1d.

**Operator decisions (19/11/2026), recorded in plan §6.2/§11, ADR-0002 (addendum) and ADR-0016 (clarification)**

1. New table `topic_sources` (migration 2), owned by YAML. `snapshot_id` points at each source's current snapshot.
2. Wikipedia text comes from the MediaWiki Action API (TextExtracts `explaintext` plus `revisions`), not the REST endpoints.
3. "Too short" means fewer than 1500 characters. This is a code constant, not a config variable.
4. `content_hash` covers the text, revision, locator and access date. A source that reverts binds the earlier snapshot again.
5. Sync never deletes Topics or snapshots. A Topic removed from YAML is only undeclared and is never picked again.

**Done**

- **New commands:**
  - `npm run topics -- sync` and `npm run topics -- refresh <slug>`.
  - Exit codes: 0 when everything is fine, 65 for an invalid bank or a broken source, 64 for an unknown slug.
- **New files:** the Topic bank format is documented in `topics/README.md`: `topics/*.yaml`, and `topics/sources/<slug>/<n>.md` with front matter.
- **Real adapter:** `HttpWikipediaClient` (`src/adapters/wikipedia-http.ts`).
- **Admission:** picks only Ready Topics and binds the current snapshot of each declared source.
- **Fixture seed:** `seed-fixture` now declares its source too.
- **Results:**
  - `tsc --noEmit` exits 0.
  - `npm test` passes 118 tests; the 3 Wikipedia contract tests are skipped unless `CONTRACT_WIKIPEDIA=1`.
  - With `CONTRACT_WIKIPEDIA=1`, the contract tests pass 3/3 against the real API on 2026-11-19.
  - Migration 2 was run on a copy of `data/system.db` and backfilled the fixture source with its current snapshot. The real file is untouched.

**Evidence per checkbox** (`test/topic-bank.test.ts`)

1. **Idempotent sync:**
   - "is idempotent by slug: YAML updates editorial fields, runtime state stays, captured sources are not refetched"
   - "never deletes a Topic removed from YAML: it keeps its snapshots and is never picked again"
   - "rejects an invalid Topic bank as a whole and writes nothing"
2. **Snapshots:**
   - "captures a Wikipedia Source Snapshot with its revision and makes the Topic a Ready Topic for the pipeline"
   - "turns a Source Excerpt file into a snapshot with its original URL, access date and locator"
3. **Broken sources:**
   - "reports each broken source per URL and never lets its Topic become a Ready Topic" (not found, renamed, too short, missing excerpt)
   - "reports an excerpt file that cannot be read as a broken source and still syncs the other sources"
4. **Refresh:**
   - "captures a new snapshot for a new revision without altering the old one or the videos bound to it"
   - "binds the restored text after a revert to an earlier version, not the reverted one"
   - "records a new revision or corrected excerpt metadata even when the text is unchanged"
   - "stores nothing when the source has not changed, and refuses an unknown slug"
5. **`video_snapshots`:** "binds the newest snapshot of each source the Topic still declares to the next video", plus the first test.
6. **Fakes and contract:**
   - Every scenario uses `FakeWikipediaClient` through `runTopics` and `runOnce` on real SQLite.
   - The opt-in contract test is `test/contract/wikipedia.test.ts`.

**Notes for later tickets**

- `topics.status` stays `ready` for a new Topic whose sources are broken, because readiness is derived. Ticket 09 (weighted choice) must keep using `READY_SOURCES_SQL` from `src/db/topics.ts`.
- Plan §6.1 lists "trạng thái" as a YAML field. By ADR-0002 status is runtime state, so the YAML schema rejects a `status:` key.
- The Topic bank is still empty: the 30 Ready Topics of the Phase 1 acceptance are the operator's to curate.
- The Wikipedia User-Agent names the tool only, with no contact details.

### 2026-11-19: acceptance

**Base and commits:** base bb49a1d (operator confirmed). Commits: 3829ad9 (feature), 0b5b7ad (review fixes), e2ef444 (first close).

**Evidence per checkbox** (all in `test/topic-bank.test.ts` unless noted; every test passed on 2026-11-19)

1. **Idempotent sync, YAML vs runtime state, referenced Topics never deleted:**
   - "is idempotent by slug: YAML updates editorial fields, runtime state stays, captured sources are not refetched"
   - "never deletes a Topic removed from YAML: it keeps its snapshots and is never picked again"
   - "rejects an invalid Topic bank as a whole and writes nothing"
2. **Immutable, content-hashed snapshots; excerpts with URL, access date, locator:**
   - "captures a Wikipedia Source Snapshot with its revision and makes the Topic a Ready Topic for the pipeline"
   - "turns a Source Excerpt file into a snapshot with its original URL, access date and locator"
3. **Broken sources reported per URL, Topic not Ready:**
   - "reports each broken source per URL and never lets its Topic become a Ready Topic" (not found, renamed, too short, missing excerpt; `runOnce()` admits nothing)
   - "reports an excerpt file that cannot be read as a broken source and still syncs the other sources"
4. **`topics refresh <slug>` without altering existing snapshots:**
   - "captures a new snapshot for a new revision without altering the old one or the videos bound to it"
   - "records a new revision or corrected excerpt metadata even when the text is unchanged"
   - "stores nothing when the source has not changed, and refuses an unknown slug"
5. **New videos bind the latest snapshots through `video_snapshots`:**
   - "binds the newest snapshot of each source the Topic still declares to the next video"
   - "binds the restored text after a revert to an earlier version, not the reverted one"
6. **Fake WikipediaClient and one opt-in contract test:**
   - All 13 scenarios use `FakeWikipediaClient` through `runTopics` and `runOnce` on real SQLite.
   - `test/contract/wikipedia.test.ts` passed 3/3 against the real API with `CONTRACT_WIKIPEDIA=1`.

**Commands run**

- `npx tsc --noEmit`: exit 0.
- `npx vitest run`: 6 files passed, 1 skipped; 118 tests passed, 0 failed, 3 skipped (the opt-in contract tests).

**Safety checks on bb49a1d..HEAD**

- No `.env`, `data/` or secret file is in the commits, and no key- or token-like string was added.
- No YouTube code was changed and nothing was uploaded to YouTube.
- The untracked `p1-smoke.tgz` was not committed.

**Code vs docs (reported, not changed)**

1. **Wording in this ticket:** it says "Wikipedia REST adapter" and "latest snapshots".
   - Per the ADR-0016 clarification, the adapter uses the Action API.
   - Per the ADR-0002 addendum, a video binds the *current* snapshot: the newest capture, or an older snapshot made current again by a revert.
2. **GLOSSARY:**
   - "Source Snapshot" says "capture of one source's text", but the content hash now also covers the revision, locator and access date.
   - "current snapshot" is used in code and ADR-0002 but is not defined. Proposed term: **Current Snapshot**, "the Source Snapshot of a declared source chosen by its latest capture; new videos bind it".
3. **Plan §6.1:** lists "trạng thái" as a YAML field; the YAML schema rejects `status:` because ADR-0002 makes status runtime state.
4. **Plan §6.2:** asks for a "User-Agent chuẩn". The User-Agent names the tool but carries no contact details, which the Wikimedia policy recommends. Contact details were left out on purpose, for privacy.
5. **Spec story 9 / ADR-0002:** only forbid deleting referenced Topics. The implementation never deletes any Topic, by operator decision; this is recorded in the ADR-0002 addendum.

**Remaining work**

- Curating the Topic bank (at least 30 Ready Topics, plan §6.3) is the operator's task.
- Ticket 09 must reuse `READY_SOURCES_SQL` and `bindSourcePack` from `src/db/topics.ts`.

**Operator steps (optional, not needed for the checkboxes)**

- Run `npm run topics -- sync` on the real data directory once topics are added. The first run migrates `data/system.db` to schema version 2; migration 2 was already checked on a copy of that file.

