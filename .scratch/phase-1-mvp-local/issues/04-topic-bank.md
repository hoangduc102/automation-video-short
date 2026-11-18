# 04: Topic bank and Source Snapshots

**What to build:** The operator curates Topics in YAML with Source Excerpts, runs `topics sync` and `topics refresh <slug>`, and the pipeline picks real Ready Topics instead of the fixture. Wikipedia sources are captured through the real Wikipedia REST adapter with revision IDs (ADR-0016).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 1-10.

- [ ] `topics sync` upserts Topics idempotently by explicit `slug`; YAML owns editorial fields, the database owns runtime state; referenced Topics are never deleted.
- [ ] Wikipedia sources get immutable, content-hashed Source Snapshots with revision ID; Source Excerpt files become snapshots with URL, access date, and locator.
- [ ] Each broken source (404, renamed, too short, missing excerpt file) is reported per URL and the Topic does not become a Ready Topic.
- [ ] `topics refresh <slug>` captures new snapshots without altering existing ones.
- [ ] New videos bind the Topic's latest snapshots through `video_snapshots`.
- [ ] Scenario tests with a fake WikipediaClient; one opt-in contract test against the real Wikipedia API.
