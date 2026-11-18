# 02: Walking skeleton: fixture topic to PUBLISHED with fakes

**What to build:** One fake video travels the whole lifecycle on the operator's machine. A fixture Topic with a fixture Source Snapshot is admitted, a fake LLM returns a canned verified script, the video reaches Gate 1 on the real dev Telegram bot, the operator presses Approve, a fake TTS returns silent audio with evenly spaced word timings, a real Remotion + FFmpeg render produces a single text-scene video, Gate 2 shows it, the operator presses Approve and publish, a fake YouTubeClient "uploads" it, and the video ends `PUBLISHED` with a link message. Every later ticket replaces one fake or deepens one step while keeping this path green.

**Blocked by:** 01 (Foundation: config, schema, state machine, Run Lock, ports)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, thin versions of user stories 41-45, 54-55, 64, 72, 78, 86-88, 92, 102.

- [x] `run-once` admits the fixture Topic (single-draft rule only), stores brief/script/claims, moves to `SCRIPT_REVIEW` before sending the Gate 1 message, and stores `tg_message_id`.
- [x] `approver` long-polls the dev bot, accepts only `TELEGRAM_CHAT_ID` + allowed user IDs, looks videos up by Callback Nonce from `<action>:<nonce>` callback data, and answers "Nút đã hết hạn" for unknown or state-mismatched nonces.
- [x] Gate 1 Approve and Reject work via CAS; a double press changes state once.
- [x] Next `run-once` runs fake TTS then a real Remotion render and FFmpeg encode of one text scene into `pending/{video_id}/`, reaching `VIDEO_REVIEW` and sending the Gate 2 message with the video.
- [x] Gate 2 Approve and publish moves `APPROVED → UPLOADING → PUBLISHED` through the fake YouTubeClient, records `youtube_video_id`, marks the Topic used, and sends a link.
- [x] The whole path is covered by one scenario test with fakes, and a manual demo on the dev bot works on Windows.
- [x] Run report lists the video, state, and step timings.

## Comments

### 2026-11-18: closed

**Commits:** 9ebcca9 (skeleton), 5a1c3c5 (review fixes), 63dfe99, e5163dd (categoryId 27 decision, plan §10.4), 54f8dc5 (Remotion Free License), 19d62ac (Gate 2 resend and grammY network cause). The base is 0e0fc3c; f50b691 committed the ticket files 02–21 unchanged.

**Done**

- **`run-once`:**
  - Admits the fixture Topic: the single-draft rule, the first ready Topic, a placeholder bucket in block 0, and Video ID collision retries.
  - Stores the brief, script and claims, and records `llm_calls`.
  - Moves the video to `SCRIPT_REVIEW` with a fresh nonce, then sends Gate 1.
  - Next run: TTS → render → encode → `VIDEO_REVIEW` → Gate 2 video.
  - Resends an unsent Gate 1 or Gate 2 message, and sends a run report.
- **`approver`:**
  - Long-polls Telegram through grammY, with an allowlist on chat ID and user ID.
  - Looks the video up by nonce and answers "Nút đã hết hạn" for an unknown or stale nonce.
  - Records each decision by CAS and clears the nonce in the same transaction.
  - Publishes through the dry-run YouTube client (IDs start with `DRY`).
- **Real adapters:** grammY, Remotion (one text scene), FFmpeg/FFprobe.
- **Stand-ins:** canned LLM, silent TTS, dry-run YouTube.
- **New commands:** `npm run dev:seed`, `npm run browser:ensure`, `npm run test:render`.
- **Results:** `tsc --noEmit` exits 0; `npm test` passes 84/84 with nothing skipped; `npm run test:render` passes 1/1 (56 s).

**Evidence per checkbox**

1. **Admission to Gate 1:** `test/walking-skeleton.test.ts` › walking skeleton: admission to Gate 1.
   - "admits the fixture Topic, stores brief, script and claims, and waits at SCRIPT_REVIEW" (state_log order, `tg_message_id` equals the sent message)
   - "admits nothing new while a video is still in the scripting phase"
   - "resends Gate 1 on the next run when the message ID was never saved"
2. **Approver:** › walking skeleton: Gate 1 buttons.
   - "ignores presses from another chat or another user entirely"
   - "answers "Nút đã hết hạn" for an unknown nonce or a button that does not fit the state"
   - › admission to Gate 1: "puts only <action>:<nonce> in the buttons, keyed by the stored Callback Nonce"
   - Long polling on the dev bot: the operator's manual demo (item 6).
3. **Gate 1 CAS:** › walking skeleton: Gate 1 buttons.
   - "approves the script by CAS and removes the buttons"
   - "changes state once when Approve is pressed twice"
   - "rejects the script by CAS"
4. **Render to Gate 2:** › walking skeleton: approved script to Gate 2.
   - "synthesizes, renders and encodes into pending/{video_id}/, then waits at VIDEO_REVIEW"
   - "resends Gate 2 on the next run, without rendering again, when the video was not delivered"
   - Real Remotion + FFmpeg: `test/render/real-render.render.ts` › "produces an H.264 + AAC 1080x1920 file whose duration matches the narration" (`npm run test:render`).
   - On the operator's machine: run report "render 60.0s · encode 4.1s", video `mzjnsy9z8y2s`.
5. **Gate 2 publish:** › walking skeleton: Gate 2 Approve and publish.
   - "uploads through the YouTube port, records the YouTube ID, marks the Topic used and sends a link"
   - "uploads once when Approve and publish is pressed twice"
   - Demo: `mzjnsy9z8y2s` reached `PUBLISHED` with `youtube_video_id = DRYede9d335`, and the Topic is `used`.
6. **Whole path:** › walking skeleton: the whole path, "takes the fixture Topic from admission to PUBLISHED with two runs and two presses". The operator confirmed on 2026-11-18 that the manual demo on the dev bot on Windows passed (Gate 1 message, Gate 2 video, DRY link).
7. **Run report:**
   - › admission to Gate 1: "reports the video, its state and step timings"
   - › approved script to Gate 2: "reports the render run with its video, state and step timings"

**During the demo:** the first Gate 2 `sendVideo` failed with a grammY `HttpError`, and the approver logged 6 intermittent `getUpdates` network errors in 11 minutes. It recovered each time. Fixed in 19d62ac (Gate 2 resend; the log now includes the wrapped network cause).

**Remaining (not fixed; awaiting operator decision)**

- **Update 2026-11-18 (commit 34fd9e5):** all 9 issues below are fixed, with 8 new scenario tests (92/92 pass, real render passes). A video left `UPLOADING` is parked in `FAILED_UPLOAD` on approver start rather than resumed; resuming it needs the session check of ticket 16.
- `/code-review` on 0e0fc3c..HEAD found 9 issues:
  1. A video left in `APPROVED` or `UPLOADING` after an approver crash is never resumed.
  2. `<`/`>` in the title or description will be rejected by the real YouTube API.
  3. A long Gate 1 header or brief can still exceed 4096 characters, so the resend loop never succeeds.
  4. The Gate 2 caption budget can go negative.
  5. A `handleUpdate` that throws drops the press silently.
  6. The upload runs inline and blocks long polling.
  7. A failed Remotion bundle stays cached for the life of the process.
  8. The Gate 2 resend loops forever when `final.mp4` is missing.
  9. The Gate 1 and Gate 2 resend loops are duplicated.
- **Deferred by design:**
  - Topic release, cooldown and blocking on reject (ticket 08).
  - Admission rules and Permuted Blocks (ticket 09).
  - Real TTS (ticket 10).
  - Music, loudness, proxy and bundled fonts (tickets 11–12).
  - The real upload and channel guard (ticket 15).
  - Upload error classes and resume (ticket 16).
  - Retry and Discard (ticket 17).
  - Startup recovery, sweeps and heartbeat (ticket 18).
- **Doc drift to review (not edited):**
  - The Gate 2 resend is new behaviour and is not in ADR-0001 or plan §10.
  - Plan §10.4 step 5 records `youtube_video_id` after the read-back; the code records it first (ADR-0005 intent).
  - Plan §10.4 step 6 error classes are not implemented yet; every upload error parks the video in `FAILED_UPLOAD`.
  - New CLI commands (`seed-fixture`, `ensure-browser`) and `test:render` are not in the spec's CLI list.
  - The Remotion Free License declaration is not recorded in plan §16.
- **Glossary candidates:**
  - Run Report: the Telegram summary after each run.
  - Dry-Run Upload: the stand-in YouTube client whose IDs start with `DRY`.
  - Fixture Topic.

**Operator steps**

- Restart `npm run approver` so it runs the code from 19d62ac. Its log then shows the cause of the intermittent Telegram network errors (`Caused by:`); send it over if they keep happening.
- FFmpeg must stay installed (or `FFMPEG_PATH`/`FFPROBE_PATH` set). The Remotion browser is in `node_modules/.remotion` (`npm run browser:ensure` after a clean install).
