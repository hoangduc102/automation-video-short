# 09: Full admission rules and anti-repetition

**What to build:** The pipeline admits new videos exactly as ADR-0009 and ADR-0011 require: WIP and In-Flight limits, the Warmup Period, the Weekly Commitment in New York weeks, Permuted Block bucket assignment, weighted Topic choice without consecutive categories, Angle Type and Structure Template rotation, anti-repetition context, and `component_hash` rejection.

**Blocked by:** 04 (Topic bank and Source Snapshots)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 11-18, 21, 22, 25, 26.

- [ ] Admission checks and the `CREATED` insert run in one `BEGIN IMMEDIATE` transaction.
- [ ] At most one video in `CREATED..SCRIPT_REVIEW`; In-Flight Videos `< MAX_IN_FLIGHT` (1 when `WARMUP_MODE=true`); Weekly Commitment `< WEEKLY_TARGET`, with DST-boundary tests.
- [ ] Each video gets a Duration Bucket from a crypto-random permutation of {25, 35, 50} with `block_no`; slots return to the block only on unpublished Terminal States.
- [ ] Topic choice is weighted by category, excludes used/blocked/cooling-down Topics, and never repeats the previous category.
- [ ] Angle Type and Structure Template differ from the previous video; scriptwriter receives the N=3 anti-repetition context; `component_hash` equal to any of the last 5 videos is rejected.
- [ ] Gate 1 shows Angle Type, Structure Template, and similarity warnings.

## Comments

### 2026-11-20: implemented

**Commits:** 5060e68 (feature), plus the review-fix commit after it.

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
