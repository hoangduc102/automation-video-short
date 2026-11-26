# YouTube Shorts Automation

Automated production, fact-verification, and human-gated publishing pipeline for short-form videos on business strategy and consumer psychology.

## Language

### Content & Scripting

**Topic**:
A curated subject entry defining a working title, category, analytical seed, and reference URLs from which a video is produced.
_Avoid_: Idea, keyword, niche

**Ready Topic**:
A Topic eligible for selection: every one of its sources has a Source Snapshot, and it is not used, blocked, or in a rejection cooldown.
_Avoid_: Available topic, open topic

**Topic Category**:
The editorial group a Topic belongs to (`pricing`, `cognitive-bias`, `scarcity`, `brand-case`, `marketing-tactic`). Topic choice is weighted by category through `TOPIC_CATEGORY_WEIGHTS`, and two consecutive videos never share one.
_Avoid_: Niche, tag, genre

**Source Snapshot**:
An immutable, content-hashed capture of one source's text at a specific timestamp, belonging to a Topic: either a Wikipedia article at a given revision or a Source Excerpt.
_Avoid_: Cached page, scraped article

**Source Excerpt**:
An operator-curated passage copied from a non-Wikipedia source (company document, research paper) and stored with its original URL, access date, and page or section locator.
_Avoid_: Clipping, scrape, manual source

**Source Pack**:
The frozen set of Source Snapshots linked to a specific Video (`video_snapshots`) as the sole ground truth for scripting and claim verification.
_Avoid_: Corpus, bibliography, reference list

**Originality Brief**:
A structured pre-script thesis specifying the core argument, causal mechanism, boundary condition where the effect stops working, counterexample, and analytical angle for a video.
_Avoid_: Outline, summary, abstract

**Angle Type**:
The analytical lens applied to a topic (counter-intuitive, brand comparison, real-world consequence, boundary of effect, or common trap), rotated so consecutive videos never share the same lens.
_Avoid_: Tone, style, category

**Structure Template**:
A reusable narrative arc across scenes (such as Misconception → Mechanism → Limit) identified by `structure_id` and rotated so consecutive videos do not repeat the same arc.
_Avoid_: Script format, layout

**Anti-Repetition Context**:
The recent videos a new script is compared with: any video in `SCRIPT_REVIEW`, then the `ANTI_REPETITION_N` (default 3) most recent videos past Gate 1, in publish order. Its first entry is the previous video.
_Avoid_: History, recent list

**Component Hash**:
The SHA-256 of a script's sequence of scene components (`component_hash`), computed from `script_json` before rendering. A script whose Component Hash equals that of any of the 5 most recent videos is sent back for regeneration.
_Avoid_: Layout hash, template hash

**Claim**:
A discrete quantitative or qualitative assertion in a script that must map to a verbatim substring in the Source Pack and pass semantic verification.
_Avoid_: Fact, stat, citation

**Channel Voice**:
The single synthetic narrator voice locked in Phase 0 and used unchanged for every Experiment Video.
_Avoid_: Narrator, TTS voice, speaker

### LLM & Verification

**Model Family**:
A grouping of LLM models that share training lineage and may carry similar reasoning biases (e.g. `gpt-oss`, `gemini`), used to enforce cross-family verification.
_Avoid_: Provider, vendor, backend

**Cross-Family Verification**:
The rule that the verifier model (`verify` and `policy` calls) must belong to a different Model Family than the model that generated the script, preventing self-grading within the same lineage.
_Avoid_: Independent check, second opinion

**Layer 1 Check**:
Code-only verification of a script: Zod schema validation, substring matching of `source_quote` against Source Snapshots, numeric format and unit matching, and claim coverage of all numbers in narration.
_Avoid_: Static check, lint

**Layer 2 Check**:
LLM-based semantic verification consisting of exactly two calls — `verify` (all claims batched) and `policy` (full script) — run only after Layer 1 passes completely.
_Avoid_: AI review, deep check

### Operations & Lifecycle

**Gate 1 (Script Review)**:
The first mandatory human checkpoint where the operator inspects, edits, or rejects the Originality Brief, script, and verified claims via Telegram before audio synthesis begins.
_Avoid_: Draft review, text approval

**Gate 2 (Video Review)**:
The second mandatory human checkpoint where the operator inspects the rendered video and metadata via Telegram before YouTube upload.
_Avoid_: Final review, publish gate

**Edit Sheet**:
A pre-formatted HTML `<pre>` message (with `force_reply`) sent by the bot when the operator presses Edit at Gate 1, listing the current script's editable fields (`title`, `hook`, `closing_question`, `description`, `tags`, `scene{i}` as the sole alias for `scenes[i-1].narration`, `headline{i}`, and flattened `data{i}.*` leaf paths) for copy-paste editing.
_Avoid_: Edit form, draft template

**First-Pass Approval**:
A video whose final transition from `SCRIPT_REVIEW` to `SCRIPT_APPROVED` happens with `edit_count = 0` (including after a return from Gate 2); the channel's first-pass approval rate divides the count of First-Pass Approvals by all videos ever sent to Gate 1 (including `SCRIPT_REJECTED` and `EXPIRED`).
_Avoid_: Auto-approval, zero-touch script

**Edit Ratio**:
The fraction of core script fields (`title`, `hook`, `closing_question`, plus each scene's `narration` and `headline`; total `3 + 2 * scene_count`) whose normalized values at the final Gate 1 approval differ from `script_original_json`, recorded alongside `edit_words_ratio` and `edit_count` as a script quality metric.
_Avoid_: Revision count, diff score

**Elastic Duration Fitting**:
Post-TTS timing adjustment that absorbs minor duration variance by tuning inter-scene pauses first (`150–400 ms`) and speech rate second (within `TTS_RATE ± 4` points), avoiding script regeneration after Gate 1 approval. A narration still outside its Duration Bucket's window afterwards is held at `TTS_DONE` and returned to Gate 1 by the operator, never moved to another bucket.
_Avoid_: Audio stretching, script trimming

**Render Plan**:
Everything the renderer draws for one video, decided by the pipeline from the approved script and the narration's Word Boundaries: the hook and each scene with its frames and stage component, and the karaoke caption lines of 3–4 words. The Remotion composition only paints it.
_Avoid_: Storyboard, timeline, render props

**Orphaned Run**:
A video generation run interrupted before reaching Gate 1 (while in `CREATED` through `SCRIPT_VERIFIED`), which is marked failed on startup recovery so its topic can be released.
_Avoid_: Zombie job, stuck task

**Parked Failure**:
A video that failed a technical stage after passing Gate 1 (TTS, render, auth, or upload); it keeps its approved script, in-flight slot, bucket slot, and topic while waiting for the operator to retry or discard it.
_Avoid_: Failed video, dead job, error state

**Terminal State**:
A video state from which no further transition is possible (`PUBLISHED`, `SCRIPT_REJECTED`, `VIDEO_REJECTED`, `EXPIRED`, `ABANDONED`, `FAILED_LLM`); only a Terminal State releases the video's in-flight slot.
_Avoid_: Final state, done, closed

**Video ID**:
A 12-character Crockford base32 lowercase string (`0-9a-hjkmnp-tv-z`) generated with a cryptographic random source, used as the primary key of `videos` and in file paths (`pending/{video_id}/`) and YouTube descriptions (`ref:{video_id}`).
_Avoid_: UUID, sequence number

**Callback Nonce**:
A 12-character cryptographic random token (same Crockford base32 alphabet as Video ID) stored on `videos` and embedded in Telegram `callback_data` as the sole key for looking up the video on button press; rotated on every Gate message send or accepted edit.
_Avoid_: Session token, CSRF token

**Upload Session URI**:
The YouTube-issued URL for a resumable upload, persisted to DB before the first byte is sent and used as the primary mechanism for detecting and resuming interrupted uploads.
_Avoid_: Upload URL, session ID

**Channel Reconciliation**:
The fallback procedure when an Upload Session URI is expired or lost: scanning the channel's uploads playlist for a video whose description contains `ref:{video_id}`, with timed retries before concluding failure.
_Avoid_: Duplicate check, playlist scan

**Run Lock**:
An exclusive OS-backed process lock acquired by `pipeline` before startup recovery or work execution (implemented via a loopback TCP port bind in application code and outer `flock` on the Linux host) that guarantees at most one active `pipeline` run and proves any previous owner is dead when acquired.
_Avoid_: PID file, DB lease

**In-Flight Video**:
A video record that has been created but has not yet reached a Terminal State (`CREATED` through `UPLOADING`, plus any Parked Failure), bounded by `MAX_IN_FLIGHT`.
_Avoid_: Pending job, active task

**Weekly Commitment**:
The count of videos not in an unpublished Terminal State (Parked Failures included) whose scheduled (`publish_at`) or actual (`published_at`) publication timestamp falls within a Monday–Sunday week in `PUBLISH_TIMEZONE` (`America/New_York`). Admission requires it plus the In-Flight Videos without a publication timestamp to stay below `WEEKLY_TARGET`.
_Avoid_: Weekly created count, output rate

**Publish Slot**:
A configured target time of day in `PUBLISH_TIMEZONE` (e.g. `19:00`, `20:00`, `21:00` ET) eligible to be assigned as a video's `publish_at` timestamp when it satisfies minimum lead time, daily cap, and Weekly Commitment limits.
_Avoid_: Time window, cron schedule

**Production Channel**:
The single real YouTube channel of the experiment; it receives only Experiment Videos.
_Avoid_: Main channel, live channel

**Test Channel**:
A separate YouTube channel owned by the operator that receives every trial upload (Phase 0 checks, upload interruption tests) and is never counted in any metric.
_Avoid_: Sandbox, dev channel, staging channel

### Experimentation & Measurement

**Experiment Video**:
One of the 30 publicly published videos evaluated by the Audience Signal Gate, numbered by publication order starting with the first public upload of Phase 1 and excluding Withdrawn Videos; the 10 MVP videos are Experiment Videos 1–10.
_Avoid_: Test video, MVP video, sample video

**Correction**:
A recorded factual error found in a published video, together with the operator's response (an in-place correction or a withdrawal).
_Avoid_: Erratum, fix, retraction

**Withdrawn Video**:
A previously public video the operator made private because of a severe factual error; it no longer counts as an Experiment Video and is replaced by the next published one.
_Avoid_: Deleted video, takedown, unpublished video

**Warmup Period**:
The channel's first 7–10 days of public publishing, starting with Experiment Video 1, during which output is throttled to one in-flight video at a time; it belongs to the channel, not to a deployment environment.
_Avoid_: Burn-in, VPS warmup, soft launch

**Duration Bucket**:
One of the discrete target length tiers (`25s`, `35s`, or `50s` in `DURATION_BUCKETS`) assigned to a video at creation time (`target_seconds`), from which scene count and word-count bounds are derived by formula, and which fixes a non-overlapping post-TTS duration window (`22–28s`, `31–39s`, `45–55s`).
_Avoid_: Length range, video duration

**Permuted Block**:
A balanced allocation group of 3 videos assigned a random permutation of `{25, 35, 50}` seconds (`block_no`). A video that reaches an unpublished Terminal State (rejected, expired, abandoned, or `FAILED_LLM`) returns its slot to its block, and the lowest block with a free slot is filled first, so published videos remain evenly balanced across Duration Buckets; a Parked Failure keeps its slot.
_Avoid_: Random sample, round-robin

**MVP Gate**:
The process-quality checkpoint (first-pass rate, edit ratio, factual errors, technical failures, cost, dead-zone text) evaluated over a rolling window of the 10 most recent videos that passed Gate 2; passing it is required before moving to the VPS.
_Avoid_: Phase 1 acceptance, quality gate

**Audience Signal Gate**:
The go/stop checkpoint evaluated when the 30th Experiment Video has Matured Metrics, passed by meeting at least 2 of the 3 retention and growth criteria.
_Avoid_: 30-video gate, final gate, success criteria

**Matured Metrics**:
Cumulative performance metrics captured for a video in `video_metric_snapshots` once at least `METRIC_MATURITY_DAYS` (7 days) have elapsed since publication, queried over the full `[publish_date, publish_date + age_days]` range rather than averaging daily percentages.
_Avoid_: Raw views, daily average

