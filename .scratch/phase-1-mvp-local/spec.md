# Spec: Phase 1 — Local MVP (Experiment Videos 1–10)

Status: ready-for-agent

Sources: `docs/plan-v3.md` (sections 3–13, especially §13 Phase 1 and prerequisites P1–P4), ADR-0001 to ADR-0019, `GLOSSARY.md`.

## Problem Statement

The operator wants to find out, at near-zero cash cost, whether a niche YouTube Shorts channel about business strategy and consumer psychology can hold viewers' attention. Producing each video by hand (picking a topic, researching sources, writing a script whose numbers are traceable, voicing it, animating it, encoding it, uploading it with the right metadata) takes too long to sustain 3–4 videos per week. Fully automating it is dangerous: a wrong number, an unfounded claim about a brand, a duplicate upload, or a video published with the wrong privacy status can damage the channel permanently.

Today the repository contains only the plan, the ADRs, the glossary, research notes, and a Phase 0 setup wizard. There is no application code. The operator needs a pipeline that runs on their own Windows machine, does the production work by itself, stops whenever anything is uncertain, and asks for a human decision at exactly two points (the script and the finished video), all from their phone via Telegram.

## Solution

A local, Windows-native Node.js system made of two processes that share one SQLite database:

- **`pipeline`** is a state-driven worker launched every 15 minutes by Windows Task Scheduler. Each run acquires the Run Lock, recovers from any crash, sweeps expired reviews, then does at most one unit of work: render one approved video, or produce one new verified script and send it to Gate 1.
- **`approver`** is a long-running Telegram long-polling bot. It accepts button presses and Edit Sheet replies from the operator only, moves videos between states with compare-and-swap, re-verifies edits, schedules Publish Slots, and performs idempotent resumable uploads to YouTube.

The operator curates a Topic bank in YAML with Source Excerpts, approves or edits scripts at Gate 1, approves, schedules, sends back, or rejects rendered videos at Gate 2, and retries or discards Parked Failures. Before Experiment Video 1 goes to the Production Channel, prerequisites P1–P4 must pass: the arm64 smoke test, the Oracle A1 render benchmark, upload interruption tests on the Test Channel, and the `gates-locked-<date>` tag. The phase is accepted when some rolling window of 10 videos that passed Gate 2 meets the MVP Gate.

## User Stories

### Topic bank and sources

1. As an operator, I want to declare each Topic in YAML with an explicit `slug`, working title, category, angle seed, and 1–3 sources, so that editorial metadata lives in git and is reviewable.
2. As an operator, I want `topics sync` to import YAML into the database idempotently by `slug`, so that I can re-run it safely after every edit.
3. As an operator, I want `topics sync` to capture a Source Snapshot for every Wikipedia source that has none yet (article text plus revision ID), so that scripts are grounded in a frozen text.
4. As an operator, I want to paste a Source Excerpt for each non-Wikipedia source into a file that also records the original URL, access date, and page or section locator, so that primary sources can be used without a fragile scraper.
5. As an operator, I want `topics sync` to report every broken source (404, renamed article, too-short text, missing excerpt file) per URL, so that I fix it while I am curating rather than at 3 a.m.
6. As an operator, I want a Topic to become a Ready Topic only when all of its sources have snapshots, so that the pipeline never starts a video on incomplete sources.
7. As an operator, I want `topics refresh <slug>` to capture new snapshots on demand, so that I can update a source deliberately without silently changing old videos.
8. As an operator, I want snapshots to be immutable and content-hashed, so that every claim of every past video can be audited against the exact text it was checked against.
9. As an operator, I want sync never to delete a Topic that is already referenced by a video, so that history stays intact.
10. As an operator, I want runtime state (status, fail, orphan, and reject counts, cooldown, used time) owned by the database and never overwritten by YAML, so that syncing does not reset the pipeline's memory.

### Topic selection and admission

11. As an operator, I want the next Topic picked at random with weights by category, so that the channel's mix follows my intent.
12. As an operator, I want two consecutive videos never to share a category, so that the feed stays varied.
13. As an operator, I want used, blocked, and cooling-down Topics excluded from selection, so that rejected ideas are not retried immediately.
14. As an operator, I want at most one video in the scripting phase at any time, so that I never face a pile of scripts to review.
15. As an operator, I want the total number of In-Flight Videos capped by `MAX_IN_FLIGHT`, narrowed to 1 during the Warmup Period, so that review queues never build up.
16. As an operator, I want new scripts generated only while the Weekly Commitment for the current week in `PUBLISH_TIMEZONE` is below `WEEKLY_TARGET`, so that output matches the 3–4 per week cadence.
17. As an operator, I want each new video assigned a Duration Bucket from a Permuted Block inside the same transaction that creates it, so that 25/35/50-second videos stay balanced.
18. As an operator, I want a bucket slot returned to the current block only when a video reaches an unpublished Terminal State, so that Parked Failures do not unbalance the block.

### Originality Brief and script generation

19. As an operator, I want an Originality Brief generated first (thesis, mechanism, boundary condition, counterexample, Angle Type), so that each video has a real argument and not a summary.
20. As an operator, I want the script generated as strict JSON against a versioned schema, so that downstream steps never parse free text.
21. As an operator, I want the Angle Type and Structure Template to differ from the previous video, so that videos do not feel templated.
22. As an operator, I want the scriptwriter to see the anti-repetition context (the N most recent approved or published videos plus any video in Gate 1), so that it avoids repeating itself.
23. As an operator, I want the scene count and word-count bounds derived by formula from the assigned Duration Bucket, `WPM_BASE`, and `PAUSE_MS`, so that durations are predictable before TTS.
24. As an operator, I want the hook stored only at script level and never repeated as the start of the first scene's narration, so that the narration does not stutter.
25. As an operator, I want each scene to propose a visual component and data, checked by rules in code, so that visuals fit what the scene explains.
26. As an operator, I want a `component_hash` computed from the script and rejected if it equals that of any of the 5 most recent videos, so that the visual rhythm varies.
27. As an operator, I want the generation fallback order to be `GROQ_MODEL`, then `LLM_PROVIDER_2_MODEL`, then `GROQ_FALLBACK_MODEL`, so that a provider outage does not stop production.
28. As an operator, I want a startup health check that lists models and fires a small schema request per provider, so that a removed model is noticed before work starts.
29. As an operator, I want transient LLM errors retried with backoff up to 3 times and schema or verification errors fed back to the model up to 3 times, so that flaky outputs self-correct within bounds.
30. As an operator, I want every LLM call (purpose, provider, model, attempt, tokens, latency, outcome) recorded, so that I can compute cost per video and audit fallbacks.

### Verification

31. As an operator, I want Layer 1 to require every `source_quote` to be a substring of its Source Snapshot after normalizing whitespace, quotes, and Unicode, so that quotes are not invented.
32. As an operator, I want Layer 1 to check that every numeric claim's number, currency, and unit appear in its quote, accepting format variants (1,000 / 1000 / 1 thousand), so that numbers are traceable.
33. As an operator, I want Layer 1 to reject any number in narration, headlines, or scene data that does not map to a claim, so that no unbacked figure reaches the screen.
34. As an operator, I want Layer 1 to enforce hook length, title, headline, and label limits, and the non-duplicated hook rule, so that layout and pacing constraints hold.
35. As an operator, I want regex policy checks to run in Layer 1, so that obvious financial, medical, or legal advice and guarantee language are caught cheaply.
36. As an operator, I want Layer 2 to run exactly two batched LLM calls (`verify` on all claims, `policy` on the full script) only after Layer 1 passes, so that semantic checks are cheap and fast.
37. As an operator, I want the `verify` response to cover exactly the set of claim IDs sent, so that a model that skips claims counts as a failed attempt.
38. As an operator, I want the verifier to come from a different Model Family than the generator, falling back to a different model of the same family with a visible "verifier không độc lập" warning, and never the same model, so that the script is not graded by its own author.
39. As an operator, I want qualitative claims about intent kept only when the source says so explicitly, so that brands are never accused without a source.
40. As an operator, I want a video with no available verifier marked `FAILED_LLM` and never sent to Gate 1, so that verification fails closed.

### Gate 1 (Script Review)

41. As an operator, I want the Gate 1 message to show the Originality Brief, hook, every scene, the claim table with quotes and source URLs, Angle Type, Structure Template, generator and verifier models, and similarity warnings, so that I can judge the script on my phone.
42. As an operator, I want the video moved to `SCRIPT_REVIEW` before the message is sent and resent on startup if no message ID was saved, so that a crash never loses a script silently.
43. As an operator, I want Approve, Edit, and Reject buttons whose callback data carries only an action and a Callback Nonce, so that buttons stay within Telegram's 64-byte limit and cannot be replayed.
44. As an operator, I want a stale or replayed button to answer "Nút đã hết hạn" without changing state, so that double presses and old messages are harmless.
45. As an operator, I want only my chat ID and user ID accepted, so that nobody else can drive the bot.
46. As an operator, I want pressing Edit to send an Edit Sheet (HTML `<pre>`, force-reply) listing the editable fields with the exact line syntax, split across two messages if it exceeds 4096 characters, so that I can copy, change, and reply.
47. As an operator, I want to send only the lines I change, using keys such as `title`, `hook`, `closing_question`, `description`, `tags`, `scene{i}`, `headline{i}`, and flattened `data{i}.*` paths, so that edits are quick on a phone.
48. As an operator, I want unknown keys, prototype-pollution paths, raw JSON, and added or removed scenes rejected, so that edits cannot corrupt the script.
49. As an operator, I want an edit verified synchronously (schema, Layer 1, Layer 2, policy) and applied all-or-nothing with per-line error messages, so that a bad edit never half-applies.
50. As an operator, I want a clear Layer 1 error ("Number X has no matching claim; remove the number or Reject the script") when my edit introduces an unbacked number, so that I know claims are read-only in v1.
51. As an operator, I want every accepted edit to bump `script_version`, rotate the Callback Nonce, record an audit row, and resend Gate 1 with fresh buttons, so that only the latest version can be approved.
52. As an operator, I want replies to outdated Edit Sheets rejected with a pointer to the latest message, so that I never edit an old version.
53. As an operator, I want Reject at Gate 1 to return the Topic to ready with a cooldown and increment its reject count, and a second rejection at either gate to block it, so that bad topics retire.

### Gate 2 (Video Review)

54. As an operator, I want the Gate 2 message to include the video (original file if at most `TELEGRAM_MAX_MB`, otherwise a 540p proxy), title, description, tags, the `containsSyntheticMedia` value, TTS provider, actual duration, and adjacency warnings (same category, Angle Type, or Structure Template next to it in the schedule), so that I can judge the final output.
55. As an operator, I want "Approve & publish publicly", "Approve & schedule", "Edit script", and "Reject" buttons, so that each decision is explicit.
56. As an operator, I want "Approve & schedule" to pick the first Publish Slot within 14 days that respects the minimum lead time, the daily cap, and the Weekly Commitment, and show it in both New York and Ho Chi Minh time, so that I know exactly when it goes live.
57. As an operator, I want to be told, without anything being scheduled, when no slot fits in 14 days, so that nothing goes out at an unexpected time.
58. As an operator, I want "Approve & publish publicly" to warn and require a second confirmation when it would exceed the daily or weekly caps, so that I cannot overshoot by accident.
59. As an operator, I want slot assignment protected by a unique index and done in the same transaction as the approval, so that two videos never share a slot.
60. As an operator, I want "Edit script" to send the video back to Gate 1 while keeping its bucket slot and Topic, discarding the old render, and resending the Edit Sheet, so that a flaw I only notice on screen does not cost me the whole video.
61. As an operator, I want re-approving an unchanged script after "Edit script" to act as a re-render, so that I can pick up a component fix without editing.
62. As an operator, I want `edit_ratio`, `edit_words_ratio`, `edit_count`, and First-Pass Approval computed at the final Gate 1 approval against the frozen original script, so that MVP Gate metrics reflect what I actually changed.
63. As an operator, I want Reject at Gate 2 to follow the same Topic rule as Gate 1, so that rejection semantics are consistent.

### Audio

64. As an operator, I want narration synthesized only after Gate 1 approval with the single Channel Voice at `TTS_RATE`, so that edits never trigger repeated synthesis and the voice never changes mid-experiment.
65. As an operator, I want Word Boundary timings captured and converted to milliseconds, so that karaoke captions line up with speech.
66. As an operator, I want Elastic Duration Fitting to adjust inter-scene pauses first (150–400 ms) and the speech rate second within a narrow band, persisting the actual rate and total pause, so that small drifts are absorbed without rewriting.
67. As an operator, I want a video still outside its bucket's duration window after fitting to be sent back to Gate 1 with the actual duration and a button, never reassigned to another bucket, so that A/B analysis stays intention-to-treat.
68. As an operator, I want background music mixed at -24 dB with sidechain ducking, SFX at scene transitions, two-pass loudness normalization to -14 LUFS, and true peak at -1.5 dBTP, so that audio is consistent across videos.
69. As an operator, I want only human-created, licensed music and SFX from the bundled assets, with licenses recorded, so that Content ID claims can be disputed.
70. As an operator, I want Azure character usage counted and an alert at 80% of the monthly quota, so that I am never surprised by HTTP 429.
71. As an operator, I want an Azure failure that survives retries to become a Parked Failure (`FAILED_TTS`) rather than a lost video, so that my Gate 1 work is preserved.

### Render and encode

72. As an operator, I want rendering fully offline from bundled fonts, emoji, icons, music, and SFX, so that renders are reproducible and never depend on the network.
73. As an operator, I want the 1080x1920 frame split into header (18%), Dynamic Stage (47%), and caption/safe zone (35%), with no text or numbers in the bottom 20% or right 12% dead zones, so that the Shorts UI never covers content.
74. As an operator, I want at least 8 components (BarChartComparison, AnimatedLineTrend, PriceDecoyCards, BigNumberCounter, FlowDiagramNodes, SplitVerdict, MythVsFact, TimelineSteps) using Auto-Fit Text, so that scenes can explain varied ideas.
75. As an operator, I want a Safe Icon and Logo Resolver that falls back to a default icon for unknown names, so that a bad icon name never crashes the render.
76. As an operator, I want four dark background styles and category palettes, so that videos look related but not identical.
77. As an operator, I want karaoke captions of 3–4 words per line with the spoken word enlarged to 115% and accent-colored, so that captions are readable without sound.
78. As an operator, I want H.264 at CRF 20 capped at 4.5 Mbps, 30 FPS, yuv420p, AAC 128k, and faststart, re-encoded at a lower cap if the file exceeds 45 MB, so that uploads and Telegram previews stay small.
79. As an operator, I want render concurrency fixed at 1 with a per-video timeout that kills the browser, so that a hung render cannot hold the machine or the Run Lock forever.
80. As an operator, I want a render skipped with a Telegram notice when free RAM is below `MIN_FREE_RAM_MB` or free disk below `MIN_FREE_DISK_GB`, so that the machine is never pushed into swap or a full disk.
81. As an operator, I want render failures after the retry limit to become a Parked Failure (`FAILED_RENDER`), so that I can retry after fixing the cause.

### Upload

82. As an operator, I want the uploader to resolve the channel of the loaded token and stop with an alert if it does not match the expected channel ID, so that a test upload can never land on the Production Channel and vice versa.
83. As an operator, I want the resumable Upload Session URI persisted before the first byte is sent, so that an interrupted upload can be resumed instead of duplicated.
84. As an operator, I want an ambiguous interruption resolved first by querying the session status and second, only when the session is gone, by Channel Reconciliation on the `ref:{video_id}` line with timed retries, so that duplicates are prevented.
85. As an operator, I want the system never to open a new upload session automatically after reconciliation fails, only when I press Retry, so that a duplicate needs my explicit consent.
86. As an operator, I want every upload to set `privacyStatus`, `publishAt` when scheduled, `selfDeclaredMadeForKids=false`, and `containsSyntheticMedia` from `SYNTHETIC_MEDIA_FLAG` explicitly, so that nothing defaults to public or undisclosed.
87. As an operator, I want the description to carry sources, Wikipedia attribution, and a final `ref:{video_id}` line that is never truncated, so that credits and reconciliation both work.
88. As an operator, I want the upload read back with `videos.list(part=status,snippet)` and the `youtube_video_id` recorded before the video is marked `PUBLISHED`, so that what YouTube holds matches what I approved.
89. As an operator, I want a stale scheduled time re-slotted before upload when it falls inside the minimum lead time, so that YouTube never receives a past `publishAt`.
90. As an operator, I want `quotaExceeded` to wait until midnight Pacific, `invalid_grant` to park the video in `FAILED_AUTH` with token-refresh instructions, and network errors to retry up to 5 times before parking in `FAILED_UPLOAD`, so that every error has a defined outcome.
91. As an operator, I want YouTube quota usage counted in Pacific-time days, so that I know how close I am to the daily limit.
92. As an operator, I want the Topic marked used and a link sent to me once the video is `PUBLISHED`, so that I can watch it.

### Parked Failures, recovery, and sweeps

93. As an operator, I want each Parked Failure to offer Retry (back to the start of the failed stage, resetting that stage's attempt counter, with a token check for `FAILED_AUTH`) and Discard (to `ABANDONED`), so that I decide what happens to machine-side failures.
94. As an operator, I want a Parked Failure left untouched for `PENDING_TTL_HOURS` to become `EXPIRED`, so that abandoned work does not hold WIP forever.
95. As an operator, I want only Terminal States to release WIP, and Topics released from Parked Failures to return to ready without a fail count, so that machine faults do not penalize Topics.
96. As an operator, I want each `pipeline` run to acquire the Run Lock (loopback TCP port) before anything else and exit with a dedicated code when another run holds it, so that two workers never run at once.
97. As an operator, I want startup recovery to roll back `TTS_RUNNING` to `SCRIPT_APPROVED` and `RENDERING` to `TTS_DONE`, mark Orphaned Runs `FAILED_LLM` with an `orphaned` note, and release their Topic (counting a fail only on a second orphaning), so that a killed process leaves no stuck videos.
98. As an operator, I want reviews older than `PENDING_TTL_HOURS` swept to `EXPIRED` with buttons removed, files deleted after the CAS, and the Topic released, so that the queue cleans itself.
99. As an operator, I want one reminder at 50% of the review TTL, and Gate messages sent silently during `NOTIFY_QUIET_HOURS`, so that I am nudged but not woken up.
100. As an operator, I want every state change done by compare-and-swap and logged in the state log, so that double presses and concurrent processes cannot corrupt a video.
101. As an operator, I want `pending/{video_id}/` deleted only on Terminal States or when "Edit script" discards a render, and orphaned folders swept, so that disk usage stays bounded without losing work.

### Reporting, safety, and operations

102. As an operator, I want a short Telegram report after every run (video, state, step timings, models used, free RAM and disk, or a stack trace), so that I know what the machine did.
103. As an operator, I want `approver` to write a heartbeat every minute and `pipeline` to alert when it is older than 15 minutes, so that a dead bot is noticed.
104. As an operator, I want logs to redact every token, key, and Upload Session URI, so that sharing a log never leaks a secret.
105. As an operator, I want configuration validated at startup (required keys present, FFmpeg/FFprobe and browser found, expected channel IDs set and different from each other), failing fast with a clear message, so that misconfiguration never surfaces mid-run.
106. As an operator, I want instructions to register two Windows Task Scheduler tasks (`run-once` every 15 minutes with "do not start a new instance"; `approver` at logon with restart on failure), plus a `dev:loop` command for manual runs, so that the MVP runs unattended on my machine.
107. As an operator, I want a way to record a Correction (video, optional claim, severity, action, note), so that errors found in published videos count against the MVP Gate.
108. As an operator, I want a command that evaluates the MVP Gate over the rolling window of the 10 most recent videos that passed Gate 2 (first-pass rate, average edit ratio, Corrections, technical failure rate, mean LLM cost; the dead-zone check stays manual), so that I know when Phase 2 may start.
109. As an operator, I want the technical failure rate to count videos that ever entered `FAILED_TTS`, `FAILED_RENDER`, or `FAILED_UPLOAD`, even if a later retry succeeded, so that the metric measures robustness honestly.
110. As an operator, I want `WARMUP_MODE` to throttle in-flight work to 1 during the channel's Warmup Period and to be turned off by config afterwards, so that the channel starts gently.

### Prerequisites before Experiment Video 1

111. As a maintainer, I want a minimal arm64 container image (Node 24, Chromium, FFmpeg, better-sqlite3, the Remotion bundle) that runs `run-once` on mock data rendering one scene, so that P1 proves the code ports to Oracle A1.
112. As a maintainer, I want a benchmark command that renders a 55-second video at concurrency 1 and reports wall time and peak RAM, so that P2 can be run on Oracle A1.
113. As a maintainer, I want an opt-in contract test suite against the real YouTube API on the Test Channel covering the four interruption scenarios and uploads-playlist propagation delay, so that P3 sets `UPLOAD_RECONCILE_WAIT_MIN` from measurements.
114. As an operator, I want the first upload to the Production Channel to be impossible to trigger by accident before P1–P4 are done, so that Experiment Video 1 is truly first and the gate thresholds are locked.

## Implementation Decisions

**Runtime and process shape**

- Node.js 24 on native Windows, no Docker in Phase 1 (ADR-0008). Two entry points share one SQLite database in WAL mode with `busy_timeout = 5000` and bounded retries on `SQLITE_BUSY`. `DATA_DIR` holds the database, `pending/`, `cache/`, `logs/`, and `secrets/`, on local NTFS outside cloud-synced folders.
- A single CLI exposes `run-once`, `approver`, `topics sync`, `topics refresh <slug>`, `dev:loop`, the MVP Gate report, Correction recording, the render benchmark, and the P3 contract test runner.
- Paths are always built with the platform path module and derived from `DATA_DIR` and the Video ID; absolute paths are never stored in the database. Binary locations come from `CHROMIUM_EXECUTABLE_PATH`, `CHROMIUM_FLAGS`, `FFMPEG_PATH`, and `FFPROBE_PATH`.

**Ports (the single test seam)**

All external systems sit behind ports injected into the application core. Production adapters and test fakes implement the same interface:

- `LlmClient`: `generateJSON(schema, prompt, purpose)` returns parsed output plus provider, model, Model Family, and token usage; `healthCheck()`.
- `TtsProvider`: synthesizes the narration segments (hook, then each scene) with a pause and a rate (the adapter builds the SSML) and returns audio, Word Boundary events and each segment's start.
- `Renderer`: takes the script, timings, and audio and returns a rendered file. `Encoder` and `MediaProbe` wrap FFmpeg and FFprobe for mixing, loudness, encoding, proxy generation, and probing duration and size.
- `YouTubeClient`: resolves the token's channel, creates a resumable session, uploads byte ranges, queries session status, lists uploads-playlist items, and reads video status and snippet.
- `TelegramClient`: send message, send video, edit reply markup, answer callback query, and the long-polling update stream.
- `WikipediaClient`: fetches article text and revision by title or URL.
- `Clock` and `RandomSource`: all time and all randomness (IDs, nonces, permutations, weighted Topic choice) go through these.
- `SystemProbe`: free RAM and free disk.

The core never imports a vendor SDK directly.

**Persistence**

- Schema exactly as `plan-v3.md` §11, which consolidates ADR-0002, 0004, 0009, 0010, 0011, 0014, 0015, and 0018: `topics` (with `slug`, `orphan_count`, `reject_count`, `cooldown_until`), `videos`, `state_log`, `source_snapshots` (`kind` is wikipedia or excerpt, with `locator`, `accessed_on`, `content_hash`, unique on topic, url, and hash), `video_snapshots`, `claims` (composite key, `snapshot_id NOT NULL`), `llm_calls`, `script_edits`, `usage_counters`, `video_metric_snapshots` (created but not populated in Phase 1), `corrections`, and `heartbeat`. `yt_cache` is not created.
- Partial unique indexes on `callback_nonce`, `publish_at`, and `youtube_video_id`. No `CHECK` constraint on `videos.state`.
- Schema migrations run at startup of either process and are idempotent.
- All timestamps are ISO 8601 UTC strings. Week and day boundaries are computed with an IANA timezone library, never fixed offsets.
- Whenever `script_json` changes, all `claims` rows for that video are deleted and re-inserted in the same transaction.

**State machine**

- An explicit, tested transition table is the only way to change `videos.state`. Every change is `UPDATE … WHERE id = ? AND state = ?`; zero affected rows means "someone else won" and is a no-op. Every change appends to `state_log`.
- Forward path: `CREATED → BRIEF_READY → SCRIPT_DRAFTED → SCRIPT_VERIFIED → SCRIPT_REVIEW → SCRIPT_APPROVED → TTS_RUNNING → TTS_DONE → RENDERING → RENDERED → VIDEO_REVIEW → APPROVED → UPLOADING → PUBLISHED`.
- Return paths: duration overshoot `→ SCRIPT_REVIEW` (ADR-0001); Gate 2 "Edit script" `VIDEO_REVIEW → SCRIPT_REVIEW` (ADR-0015).
- Parked Failures (ADR-0014): `FAILED_TTS → SCRIPT_APPROVED`, `FAILED_RENDER → TTS_DONE`, `FAILED_AUTH | FAILED_UPLOAD → APPROVED` on Retry; any Parked Failure `→ ABANDONED` on Discard or `→ EXPIRED` on TTL.
- Terminal States: `PUBLISHED`, `SCRIPT_REJECTED`, `VIDEO_REJECTED`, `EXPIRED`, `ABANDONED`, `FAILED_LLM`. Only these release the In-Flight Video slot. When unpublished, they also return the Duration Bucket slot to the current Permuted Block.
- Topic consequences on entering a Terminal State follow `plan-v3.md` §10.1.

**Run Lock and pipeline run order**

- `acquireRunLock()` binds `127.0.0.1:RUN_LOCK_PORT`; `EADDRINUSE` exits immediately with a dedicated exit code.
- Run order: lock → migrations → config and health checks → startup recovery → expiry, reminder, and orphan sweeps → resend any `SCRIPT_REVIEW` with no message ID → at most one unit of work (render one `SCRIPT_APPROVED` or `TTS_DONE` video first; otherwise admit and script one new video) → run report → exit.
- Admission (WIP check, Weekly Commitment check, Topic choice, bucket assignment, `CREATED` insert) is one `BEGIN IMMEDIATE` transaction.

**LLM and verification**

- Providers: Groq (`gpt-oss` family) and Gemini (`gemini` family), configured as in ADR-0003.
- Brief and script generation use strict JSON Schema structured output plus Zod validation in code. A provider without strict schema support uses JSON mode plus Zod plus retry.
- Verification is one shared library used by both `pipeline` and `approver`, in this order: Zod → Layer 1 → regex policy → Layer 2 `verify` (one batched call; the returned claim-ID set must equal the sent set) → Layer 2 `policy` (one call).
- Verifier selection enforces Cross-Family Verification and is derived from `llm_calls`. `approver` therefore needs LLM credentials, but never Azure credentials.
- Normalization (NFC, whitespace, quotes, dashes, ellipses) is applied for comparison and verification only; the operator's text is stored as typed.

**Gate interactions**

- Callback data is `<action>:<nonce>`. The nonce is 12 characters of Crockford base32, from a cryptographic source, and is the sole lookup key. It rotates on every Gate message, accepted edit, return to review, and Gate 2 send. A missing nonce or a state mismatch answers "Nút đã hết hạn".
- Every update is checked against `TELEGRAM_CHAT_ID` and `TELEGRAM_ALLOWED_USER_IDS`.
- Telegram messages use HTML parse mode with escaping, never MarkdownV2.
- The Edit Sheet syntax, whitelist, continuation rule, and all-or-nothing semantics follow ADR-0010. Claims are read-only in v1, and scene count is fixed.
- Metric computation happens on the final `SCRIPT_REVIEW → SCRIPT_APPROVED` transition (ADR-0015).
- Publish Slot selection, the daily cap, the immediate-publish double confirmation, and dual-timezone display follow ADR-0009.

**Audio, render, encode**

- `TtsProvider` has a single Azure implementation using the locked Channel Voice (ADR-0017). Word Boundary offsets are converted from 100 ns ticks to milliseconds. Character usage goes to `usage_counters`.
- Elastic Duration Fitting bounds follow the ADR-0001 addendum; duration windows are fixed per Duration Bucket (ADR-0011 §1 addendum).
- Remotion is bundled once and reused. Concurrency is 1, with a per-video timeout. Free RAM and free disk are checked before each render.
- Encoding parameters, the size ceiling, the re-encode rule, and the 540p proxy rule follow `plan-v3.md` §8. YouTube always receives the original file.

**Upload**

- Runs inside `approver`. A channel guard runs before every upload (ADR-0013).
- Session handling and Channel Reconciliation follow ADR-0005. The Upload Session URI is persisted before the first byte and is redacted in logs.
- The description builder truncates the body before appending the `ref:{video_id}` line.
- OAuth scopes are exactly `youtube.upload`, `youtube.readonly`, and `yt-analytics.readonly` (ADR-0007). `videos.update` is never called.

**Identifiers**

- Video ID and Callback Nonce are 12 characters of lowercase Crockford base32 from a cryptographic random source. An insert that collides on the ID retries up to 3 times.
- Any Video ID that arrives from outside (CLI arguments, a `ref:` line) must match the ID pattern before it is used in a path or a query (ADR-0004).

**Configuration**

- Variables are those of `plan-v3.md` §15 and `.env.example`, including `YT_EXPECTED_CHANNEL_ID` and `YT_TEST_EXPECTED_CHANNEL_ID`. Startup refuses to run if the two are equal or the one in use is missing.
- `SYNTHETIC_MEDIA_FLAG` stays `true` for the whole experiment (ADR-0006).

**Launch guard**

Uploading to the Production Channel requires the `gates-locked-<date>` tag to exist and an explicit operator action to enable the production token. This enforces P4 and ADR-0012 mechanically.

## Testing Decisions

**What makes a good test**

- A test describes externally observable behaviour: given a database state and fake-port behaviour, invoking `pipeline.runOnce()` or `approver.handleUpdate(update)` produces a resulting database state, the Telegram messages or button edits sent, and the YouTube calls made.
- Tests never assert on private functions, internal call order, or intermediate data structures. A refactor that keeps behaviour must not break a test.
- Every test uses a fresh real SQLite file, so CAS, `BEGIN IMMEDIATE`, partial unique indexes, and migrations are exercised for real.
- `Clock` and `RandomSource` fakes make time-based rules (TTL, reminders, quiet hours, DST weeks, Publish Slots, Pacific quota days) and random rules (Permuted Blocks, weighted choice, nonces) deterministic.

**The seam**

- The primary and default seam is the process boundary: the two entry points with all external systems faked through the ports above. Complex logic is tested through this seam by scenario rather than through extra seams. That logic includes Layer 1 matching, the Edit Sheet parser, edit metrics, Publish Slot selection, the Weekly Commitment, Permuted Block allocation, Elastic Duration Fitting, the startup recovery matrix, the expiry sweep, the Parked Failure lifecycle, upload resume and reconciliation, and the channel guard.
- Scenario coverage includes, at minimum:
  - double press of Approve uploads once;
  - stale nonce answers "Nút đã hết hạn";
  - a foreign chat or user is ignored;
  - a crash in each in-flight state recovers on the next run;
  - an Orphaned Run releases its Topic;
  - each of the four resumable interruption outcomes, from status-query responses scripted on the fake;
  - reconciliation found and not found;
  - `invalid_grant`, `quotaExceeded`, and network-error paths;
  - duration overshoot returns to Gate 1;
  - Gate 2 "Edit script" round trip with and without changes and its effect on First-Pass Approval;
  - Gate 1 and Gate 2 reject cooldown, and blocking on the second rejection;
  - Retry and Discard on every Parked Failure, and TTL expiry of a Parked Failure;
  - WIP and Weekly Commitment admission across a DST boundary;
  - no Publish Slot available within 14 days;
  - edits rejected for unknown keys, prototype paths, unbacked numbers, or length overflow;
  - verifier fallback, with a warning when same-family and `FAILED_LLM` when none is available;
  - the Run Lock held, so a second run exits with the dedicated code;
  - the channel guard mismatch;
  - the launch guard without the `gates-locked` tag;
  - the MVP Gate report over a rolling window that includes a Correction and a retried technical failure.

**Secondary suites (not in the default run)**

- **Adapter contract tests** run only when an explicit opt-in environment variable is set and call real services: Groq and Gemini structured output, Azure synthesis with Word Boundary, the Wikipedia REST API, Telegram send and edit on the dev bot, and YouTube on the Test Channel only. YouTube runs require the operator's explicit permission for each run (AGENTS.md). The YouTube part doubles as prerequisite P3.
- **Render snapshot tests** of each component with short, long, and very long strings, Auto-Fit, and dead-zone checks. They are generated and compared only inside the Linux container (ADR-0008), plus one fixed reference video compared after dependency upgrades.
- **Benchmark and smoke** commands for P1 and P2 are run manually on Oracle A1 and are not part of CI.

**Prior art**

None yet. The repository contains only documentation and the Phase 0 setup wizard script. This spec establishes the testing pattern.

## Out of Scope

- Phase 2 deployment: docker-compose with two services, host cron with `flock`, nightly backups to off-VPS storage, monthly image updates. The minimal arm64 image needed for P1 and P2 **is** in scope.
- edge-tts, Piper, or any TTS other than the locked Azure Channel Voice (ADR-0017).
- Competitor-channel research, the `yt_cache` table, `search.list`, and the UUSH check (plan §6.3, deferred to Phase 3).
- The YouTube Analytics collection job, populating `video_metric_snapshots`, the weekly Analytics digest, and the Audience Signal Gate evaluation (Phase 3, backfilled from history).
- An automatic HTML or PDF source extractor (ADR-0016, Phase 3).
- Editing claims at Gate 1, and adding or removing scenes in an edit (ADR-0010 v1 limits).
- `AUTO_APPROVE`, custom thumbnails (`thumbnails.set`), `videos.update`, and any automated correction or withdrawal of published videos (ADR-0007, ADR-0018).
- Multiple channels, multiple languages, investment or personal-finance content.
- Automated measurement of the on-phone Shorts dead zones. The operator checks this manually on a physical phone.

## Further Notes

- **Phase ordering.** Phase 0a (accounts, keys, Test Channel, OAuth tokens, Groq/Gemini checks, Oracle account, Channel Voice lock, `WPM_BASE` measurement, data policy page) must be complete before this work starts. Within Phase 1, P1 follows build step 1, P2 follows build step 6, and P3 and then P4 follow build step 7 (plan §13).
- **Real uploads.** Per AGENTS.md, an agent implementing this spec must never upload to YouTube, Test Channel included, without the operator's explicit permission for that run.
- **Language assumption.** The plan implies, but never states, TypeScript: Zod, React-based Remotion components, and typed ports. This spec assumes TypeScript on Node 24.
- **Telegram library.** Either grammY or telegraf is acceptable (plan §10.3). The `TelegramClient` port makes the choice reversible.
- **Superseded plan text.** Plan §10.3 still says callback data contains the Video ID. ADR-0004 supersedes this: callback data is `<action>:<nonce>` only.
- **Gaps to resolve during implementation, not assumed here:**
  - the format of `NOTIFY_QUIET_HOURS`;
  - configuration names for the anti-repetition window N (default 3) and the reject cooldown (default 14 days), which ADR-0009 calls configurable but does not name;
  - how the running process chooses between the Test Channel token and the Production Channel token. The recommendation is one active token file per environment with its expected channel ID, plus the launch guard.
- **Pending confirmation.** The definition of technical failure rate in user story 109 is the interpretation written into plan §12.2 after ADR-0014. The operator should confirm it before the `gates-locked-<date>` tag.
