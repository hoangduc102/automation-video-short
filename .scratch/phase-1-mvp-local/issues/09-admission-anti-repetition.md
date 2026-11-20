# 09: Full admission rules and anti-repetition

**What to build:** The pipeline admits new videos exactly as ADR-0009 and ADR-0011 require: WIP and In-Flight limits, the Warmup Period, the Weekly Commitment in New York weeks, Permuted Block bucket assignment, weighted Topic choice without consecutive categories, Angle Type and Structure Template rotation, anti-repetition context, and `component_hash` rejection.

**Blocked by:** 04 (Topic bank and Source Snapshots)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 11-18, 21, 22, 25, 26.

- [x] Admission checks and the `CREATED` insert run in one `BEGIN IMMEDIATE` transaction.
- [x] At most one video in `CREATED..SCRIPT_REVIEW`; In-Flight Videos `< MAX_IN_FLIGHT` (1 when `WARMUP_MODE=true`); Weekly Commitment `< WEEKLY_TARGET`, with DST-boundary tests.
- [x] Each video gets a Duration Bucket from a crypto-random permutation of {25, 35, 50} with `block_no`; slots return to the block only on unpublished Terminal States.
- [x] Topic choice is weighted by category, excludes used/blocked/cooling-down Topics, and never repeats the previous category.
- [x] Angle Type and Structure Template differ from the previous video; scriptwriter receives the N=3 anti-repetition context; `component_hash` equal to any of the last 5 videos is rejected.
- [x] Gate 1 shows Angle Type, Structure Template, and similarity warnings.

## Comments

### 2026-11-20: implemented

**Commits:** 5060e68 (feature), 5cf8247 (review fixes).

**What was built**

- `src/pipeline/admission.ts`: one `BEGIN IMMEDIATE` transaction (`writeTransaction`) runs the checks and the insert. The checks are: no video in `CREATED..SCRIPT_REVIEW`; In-Flight Videos (every non-terminal state, Parked Failures included) `< MAX_IN_FLIGHT`, or `< 1` when `WARMUP_MODE=true`; `committed(week) + in-flight without a publish time < WEEKLY_TARGET`. Then it picks the Topic and the Duration Bucket, draws the Structure Template, inserts the `CREATED` row and binds the Source Pack. `run-once` checks the same rules before the LLM health check. A refusal other than "a draft is in progress" adds a line to the run report.
- `src/domain/time-zone.ts`: the Monday-to-Monday week in `PUBLISH_TIMEZONE`, computed with `Intl` (ICU's IANA data), never fixed offsets.
- Permuted Block: a video holds its block slot while it is in flight or published. The new video takes a uniformly random free slot of the lowest block with a free slot, else block `max + 1`. Drawing the free slots one at a time is a uniform permutation, so no permutation is stored.
- Topic choice: Ready Topics (status `ready`, cooldown over, `READY_SOURCES_SQL`) grouped by category, minus the previous video's category. A category is picked by weight, then a Topic uniformly. All randomness goes through `RandomSource` (`src/domain/random-choice.ts`, rejection sampling).
- `src/db/recent-videos.ts`: the anti-repetition context. It lists videos in `SCRIPT_REVIEW` first, then videos past Gate 1 in publish order. The first entry is "the previous video".
- `src/pipeline/scripting.ts`: the brief prompt lists the allowed Angle Types (`[angle_types:…]`), and a brief that reuses the previous one is fed back. The script prompt carries `[structure_id:…]` and `[angle_type:…]`. A script that leaves either, or whose `component_hash` (SHA-256 of the scene component sequence) equals one of the last 5 videos, is fed back within the same retry budget as Layer 1. Both prompts show every Gate 1 video plus the `ANTI_REPETITION_N` most recent videos past Gate 1 (title, hook, thesis, Angle Type, Structure Template, components). `angle_type`, `structure_id` and `component_hash` are stored on `videos`.
- `src/gates/gate1.ts`: similarity warnings against the 2 previous videos.
- The dev `CannedLlmClient` follows the new markers. The smoke run pins `DURATION_BUCKETS=25` because its canned script is a 25-second one.

**Operator decisions (2026-11-20)**

- Category weights: `TOPIC_CATEGORY_WEIGHTS=category:weight,…`. An unlisted category weighs 1 and weight 0 never picks it. The value is listed in `.env.example`.
- The Structure Template is drawn by code from the 5 of plan §7.1, never the previous one. The LLM picks the Angle Type from the 5 minus the previous one. IDs are `misconception-mechanism-limit`, `case-rule-exception`, `question-thought-experiment-conclusion`, `before-after`, `three-signs` and `counter-intuitive`, `brand-comparison`, `real-world-consequence`, `effect-boundary`, `common-trap`.
- The Gate 1 similarity warning names a video when it shares the category, Angle Type, Structure Template or component order with the new script, or when content words overlap by Jaccard ≥ 0.35. Content words have 4 or more letters and are not stopwords; they come from the title, hook, narrations and closing question.
- Permuted Block: the lowest block with a free slot is filled first.
- Weekly Commitment: Parked Failures without a publish time count as in-flight videos without a publish time. ADR-0014 supersedes the `FAILED_*` wording of ADR-0009 §2; there, `FAILED_*` now means `FAILED_LLM`. The ADR is unchanged.
- Permuted Block slots return only on unpublished Terminal States (story 18). ADR-0014 supersedes the `FAILED_*` wording of ADR-0011 §2. The ADR is unchanged.
- "Previous video" ordering: videos with a publish time (`publish_at`, else `published_at`) are ordered by it. A video past Gate 1 with no publish time yet counts as newer than all of them, because it takes a later free slot. Videos with no publish time are ordered by their latest Gate 1 approval.
- The spec left the anti-repetition setting's name open. It is `ANTI_REPETITION_N`, default 3. The component-hash window of 5 and the similarity window of 2 are constants from plan §9 and §7.6.

**Tests** (through `runOnce()` and `handleUpdate()`, real SQLite, fake ports):

- `test/admission.test.ts`: WIP, In-Flight and Warmup; the Weekly Commitment at the fall and spring DST changes, checked by mutation against fixed UTC−5 and UTC−4; Permuted Blocks, returned slots, Parked Failure slots and lowest-block-first; weighted choice over 120 admissions, with weight 0, exclusions, the consecutive-category rule and bad config.
- `test/anti-repetition.test.ts`: Structure Template rotation; Angle Type and Structure feedback; the N=3 context in publish order, including an unscheduled approved video; `ANTI_REPETITION_N`; the `component_hash` window of 5.
- `test/gate1-similarity.test.ts`: Angle Type and Structure on Gate 1, and each warning kind inside the 2-video window but not outside it.
- `test/fakes/fake-writer.ts` is a well-behaved fake scriptwriter for many-video scenarios. `FakeLlmClient` gained standing answers, answers computed from the request, and `followsAssignedStructure`.
- The default test env pins `DURATION_BUCKETS=25` so the canned 25-second script stays valid.

`npm run smoke` passed on Windows.

**Review:** two-axis review done. These fixes are in the review-fix commit:

- "previous video" ordering;
- `AdmissionRefusal` naming;
- one shared admission decision;
- a `BucketSlot` type;
- a `StructureTemplate` type;
- a shared prompt-marker reader and writer (`src/llm/prompt-markers.ts`);
- `test/fakes/fake-writer.ts` moved under `test/fakes/`;
- the unused "scripting" note removed.

Not changed (judgement calls):

- `sqlStates()` interpolates constant state names.
- The "unpublished Terminal State" wording follows the spec.
- Callers slice the `recentVideos()` result themselves.
- No WIP test crosses a DST boundary, because WIP does not depend on time.

### 2026-11-20: acceptance check (not closed)

**Range:** `ce536de..HEAD`. `ce536de` is the commit before the first "(ticket 09)" commit. The range holds 5060e68 (feature) and 5cf8247 (review fixes).

**Evidence per checkbox**

1. **Admission checks and the `CREATED` insert in one `BEGIN IMMEDIATE` transaction.** Not met: there is no evidence from a test.
   - In the code, `admitVideo` (`src/pipeline/admission.ts`) runs the checks, the Topic and bucket choice, the insert and the Source Pack bind inside one `writeTransaction`, which calls `.immediate()`.
   - `test/video-states.test.ts` covers `writeTransaction` against a second writer.
   - No test shows that admission re-checks inside the transaction while another process holds the write lock.
   - Proposed test: a worker thread holds `BEGIN IMMEDIATE` and inserts a video in `SCRIPT_REVIEW` during `runOnce()`; after its commit, admission must refuse.
2. **WIP, In-Flight, Warmup and Weekly Commitment with DST tests.** Met. All tests are in `test/admission.test.ts`:
   - "admission: WIP and In-Flight limits" › "admits nothing while MAX_IN_FLIGHT videos are in flight, Parked Failures included";
   - › "admits a video once in-flight work drops below MAX_IN_FLIGHT, Terminal States not counting";
   - › "narrows the In-Flight limit to 1 in the Warmup Period";
   - › "keeps at most one video in the scripting phase even below MAX_IN_FLIGHT";
   - "admission: Weekly Commitment in PUBLISH_TIMEZONE weeks" › "counts a video published late on the Sunday that ends EDT in that New York week" (fall change);
   - › "starts the week at Monday 00:00 EDT after the spring change, counting scheduled videos by publish_at" (spring change);
   - › "counts in-flight videos without a publish time and ignores rejected or failed ones".
   - The DST tests fail when `PUBLISH_TIMEZONE` is replaced by a fixed UTC−5 or UTC−4 (mutation run on 2026-11-20).
3. **Duration Bucket from a crypto-random permutation, `block_no`, slots returned only on unpublished Terminal States.** Met. All tests are in `test/admission.test.ts`:
   - "admission: Permuted Block Duration Buckets" › "gives each block of three videos a permutation of 25, 35 and 50 and then opens the next block";
   - › "draws the order at random";
   - › "returns the slot of a video that ended unpublished to its block, before any later block, but keeps a Parked Failure slot".
   - "Crypto" comes from the wiring: `run-once` and `smoke` in `src/cli/bin.ts` pass `cryptoRandomSource` (`node:crypto` `randomBytes`), and `npm run smoke` ran admission with it.
4. **Weighted Topic choice, exclusions, no repeated category.** Met. All tests are in `test/admission.test.ts`:
   - "admission: weighted Topic choice" › "never repeats the previous video's category, and waits when only that category is ready";
   - › "skips used, blocked, in-use and cooling-down Topics";
   - › "picks categories in proportion to TOPIC_CATEGORY_WEIGHTS, never one weighted 0";
   - › "refuses a malformed TOPIC_CATEGORY_WEIGHTS at startup".
5. **Angle Type and Structure Template differ, N=3 context, `component_hash` window of 5.** Met. All tests are in `test/anti-repetition.test.ts`:
   - "Angle Type and Structure Template rotation" › "draws a Structure Template other than the previous video's and the script follows it";
   - › "feeds a script that leaves its Structure Template or Angle Type back to the model";
   - › "feeds a brief that reuses the previous video's Angle Type back to the model";
   - "anti-repetition context" › "shows the brief and the scriptwriter the 3 most recent videos past Gate 1, in publish order";
   - › "takes an approved video without a publish time, not an earlier-approved scheduled one, as the previous video";
   - › "shows as many videos as ANTI_REPETITION_N";
   - "component_hash" › "feeds back a component sequence used by one of the last 5 videos, but accepts that of the 6th".
6. **Gate 1 shows Angle Type, Structure Template and similarity warnings.** Met. All tests are in `test/gate1-similarity.test.ts`:
   - "Gate 1 shows Angle Type, Structure Template and similarity warnings" › "shows the Angle Type and Structure Template, and no warning for unlike videos";
   - › "warns about a category, Angle Type, Structure Template, component order or wording shared with either of the 2 previous videos".

**Commands run on 2026-11-20**

- `npx tsc --noEmit`: exit 0.
- `npx vitest run`: 13 files passed and 3 skipped; 262 tests passed, 0 failed, 14 skipped.
  - The skipped tests are the opt-in contract suites `test/contract/gemini.test.ts` (6), `groq.test.ts` (5) and `wikipedia.test.ts` (3).
- `npm run smoke` (Windows, real Remotion and FFmpeg, dry-run YouTube): `smoke: ok`, run after each commit.

**AGENTS.md:**

- No `.env`, `data/` or secret is in `ce536de..HEAD`. `.env.example` gained only `TOPIC_CATEGORY_WEIGHTS` and `ANTI_REPETITION_N`.
- Nothing was uploaded to YouTube: the tests use `FakeYouTubeClient`, and the smoke run uses `DryRunYouTubeClient`.

**Documentation drift.** The docs were not changed.

- ADR-0009 §1 orders the context by publish time, "falling back to Gate 1 approval timestamp". The code puts unscheduled videos past Gate 1 after every scheduled or published one (operator decision, 2026-11-20).
- ADR-0009 §2 and the GLOSSARY "Weekly Commitment" ("non-failed") exclude `FAILED_*`. The code counts Parked Failures: in the committed count when they have a publish time, and as in-flight without a publish time otherwise (operator decision).
- ADR-0011 §2 and the GLOSSARY "Permuted Block" ("failed runs") return the slot on `FAILED_*`. The code keeps Parked Failure slots, as story 18 and ADR-0014 say.
- ADR-0011 §2 draws one permutation per block. The code draws the free slots one at a time, which gives the same distribution, and fills the lowest block with a free slot first (operator decision).
- Plan §15 does not list `TOPIC_CATEGORY_WEIGHTS`, `ANTI_REPETITION_N` or `REJECT_COOLDOWN_DAYS` (the last from ticket 08). They are only in `.env.example`.

**GLOSSARY proposals** (not added):

- **Topic Category**: one of `pricing`, `cognitive-bias`, `scarcity`, `brand-case`, `marketing-tactic`; weighted by `TOPIC_CATEGORY_WEIGHTS`.
- **Anti-Repetition Context**: the videos in Gate 1 plus the `ANTI_REPETITION_N` most recent videos past Gate 1, in publish order; its first entry is the previous video.
- **Component Hash**: SHA-256 of a script's scene component sequence; it must differ from the last 5 videos.

**Remaining:** checkbox 1 needs the proposed test, then the ticket can close. The status stays `ready-for-agent`.

**Operator steps:**

- None required.
- Optional: set `TOPIC_CATEGORY_WEIGHTS` in `.env` if the categories should not weigh the same.

### 2026-11-20: checkbox 1 evidence and close

**Commit:** 89b3faa, test only.

**Checkbox 1 (one `BEGIN IMMEDIATE` transaction):** met. The evidence is the test in `test/admission.test.ts`: "admission: one BEGIN IMMEDIATE transaction" › "re-checks the rules inside its write transaction, so a draft committed meanwhile by another process wins".

- A worker thread stands in for the other process. It takes `BEGIN IMMEDIATE`, inserts a video in `SCRIPT_REVIEW` without committing, and holds the lock for 1.5 s.
- `runOnce()` passes the check made before the health check, because the row is not committed yet, and runs the health check.
- `admitVideo` then waits for the write lock, re-checks the rules and refuses.
- Result: no brief call and no second video.
- Mutation check: moving `decide()` out of `writeTransaction` makes the test fail (a brief is generated). The code was restored afterwards.

**Commands:**

- `npx tsc --noEmit`: exit 0.
- `npx vitest run`: 13 files passed and 3 skipped; 263 tests passed, 0 failed, 14 skipped (the opt-in contract suites only).

**Status:** resolved; every checkbox has evidence.

**Remaining:**

- The documentation drift and the GLOSSARY proposals in the previous comment wait for the operator's decision.
- There are no operator steps. Optional: `TOPIC_CATEGORY_WEIGHTS` in `.env`.

### 2026-11-20: documentation aligned (operator approved)

The operator approved closing the documentation drift listed above. The docs are now updated:

- **`docs/adr/0009-…`:**
  - §1 addendum: the publish-order rule for "the previous video", `ANTI_REPETITION_N`, the Structure Template and Angle Type rotation with the `component_hash` window, and the Gate 1 similarity warning.
  - §2 addendum: Parked Failures stay in the Weekly Commitment and the In-Flight cap; only `FAILED_LLM` and `ABANDONED` are excluded.
- **`docs/adr/0011-…` §2 addendum:**
  - the unpublished Terminal States that return a slot, while Parked Failures keep theirs;
  - lowest-block-first;
  - drawing free slots one at a time.
- **`GLOSSARY.md`:**
  - new entries Topic Category, Anti-Repetition Context and Component Hash;
  - Weekly Commitment and Permuted Block reworded to match.
- **`docs/plan-v3.md` §15:** adds `REJECT_COOLDOWN_DAYS`, `TOPIC_CATEGORY_WEIGHTS` and `ANTI_REPETITION_N`.
