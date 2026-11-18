# 01: Foundation: config, schema, state machine, Run Lock, ports

**What to build:** The application core exists and `run-once` completes a no-op run end to end: it acquires the Run Lock, validates configuration, migrates the database to the plan §11 schema, and sends a run report through the Telegram port. All external systems are reachable only through ports, each with a test fake, and a scenario test harness drives `pipeline.runOnce()` against a fresh real SQLite file. This is the prefactor every other ticket builds on.

**Blocked by:** None (can start immediately)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 96, 100, 104, 105.

- [x] CLI exposes `run-once` and `approver` entry points (approver may idle for now).
- [x] Configuration is validated at startup and fails fast with a clear message for missing keys, missing FFmpeg/FFprobe or browser, and equal or missing `YT_EXPECTED_CHANNEL_ID` / `YT_TEST_EXPECTED_CHANNEL_ID`.
- [x] Idempotent migrations create every §11 table and partial unique index (no `yt_cache`, no `CHECK` on `videos.state`); WAL and `busy_timeout` are set.
- [x] A tested transition table is the only way to change `videos.state`; every change is a compare-and-swap and appends to `state_log`; a lost CAS is a no-op.
- [x] Run Lock binds the loopback port; a second concurrent `run-once` exits immediately with a dedicated exit code (scenario test).
- [x] Ports defined with fakes: LlmClient, TtsProvider, Renderer, Encoder/MediaProbe, YouTubeClient, TelegramClient, WikipediaClient, Clock, RandomSource, SystemProbe.
- [x] Logger redacts tokens, keys, and Upload Session URIs (test).
- [x] Video ID and Callback Nonce generators produce 12-char lowercase Crockford base32 from RandomSource; external Video IDs are validated against the pattern.
- [x] Scenario test: `run-once` on an empty database sends one run report and exits cleanly.

## Comments

### 2026-11-18: closed (commits f5fbe6c, b1b76dd; baseline 45096e3)

**Done**

- `src/cli/bin.ts` exposes `run-once` and `approver`. Exit codes: 0 ok, 1 failure, 64 usage, 75 Run Lock held, 78 configuration invalid. Approver validates config, migrates, and idles.
- Config validation (`src/config/`) collects every problem in one message and never echoes values.
- Migration 1 is the plan §11 schema, applied idempotently by `PRAGMA user_version`.
- `transitionVideoState()` is the only `videos.state` writer (CAS + `state_log`). Writes go through `writeTransaction()`: `BEGIN IMMEDIATE` plus 3 bounded `SQLITE_BUSY` retries (ADR-0008).
- All 11 ports have fakes in `test/fakes/`. Production adapters exist for Clock, crypto RandomSource, SystemProbe and Telegram `sendMessage` only.
- Typecheck is clean. 54/54 tests pass, 0 skipped.

**Evidence per checkbox**

1. **CLI entry points:** manual run on 2026-11-18 with a fake env file in the scratchpad.
   - `run-once` with an empty config → exit 78.
   - An unknown command → exit 64.
   - `approver` logged "approver started" and was still running after 5 s. Its database was at `user_version` 1 with 12 tables.
2. **Config validation:** `test/run-once.test.ts` › configuration validation.
   - "fails fast naming every missing required key, without contacting Telegram"
   - "fails fast when FFmpeg cannot be run" and "fails fast when FFprobe cannot be run"
   - "uses FFMPEG_PATH and FFPROBE_PATH when they are set"
   - "fails fast when no browser is found"
   - "fails fast when YT_EXPECTED_CHANNEL_ID is missing", "fails fast when YT_TEST_EXPECTED_CHANNEL_ID is missing", "fails fast when both channel IDs are equal"
   - "rejects a malformed …" (9 cases)
   - "never echoes a secret value in the error"
3. **Migrations:** `test/run-once.test.ts` › schema migrations.
   - "creates every plan §11 table, without yt_cache, in WAL mode"
   - "creates the partial unique indexes on nonce, publish_at and youtube_video_id"
   - "puts no CHECK constraint on videos.state"
   - "is idempotent across runs and keeps existing rows"
   - `busy_timeout` is checked by command: `openDatabase()` reports `busy_timeout 5000`, `journal_mode wal`, `foreign_keys 1`.
4. **Transition table:** `test/video-states.test.ts` › transitionVideoState.
   - "accepts exactly the edges of the plan and ADRs, and refuses every other pair" (23×23 pairs)
   - "never moves a video out of the Terminal State …" (6 cases)
   - "moves the video by compare-and-swap and appends to state_log"
   - "is a no-op when another actor already moved the video (lost CAS)"
   - "refuses an edge that is not in the table and leaves the database untouched"
   - "rolls the state change back with the caller transaction"
   - "retries past busy_timeout …" and "gives up with SQLITE_BUSY after a bounded number of retries"
   - `grep` finds a single `UPDATE videos SET state` in `src`, in `src/db/video-state-store.ts`.
5. **Run Lock:** `test/run-once.test.ts` › Run Lock.
   - "makes a second concurrent run-once exit immediately with the dedicated code"
   - "is released when a run ends, so the next run proceeds"
   - Manual cross-process check: another process held 127.0.0.1:58498, and `run-once` exited 75.
6. **Ports and fakes:** `src/ports/*.ts` and `test/fakes/*.ts`. `tsc --noEmit` passes, so every fake implements its port. Only the Telegram, Clock, Random and SystemProbe fakes are exercised by tests so far.
7. **Redaction:** `test/run-once.test.ts` › secret redaction.
   - "keeps tokens, keys and Upload Session URIs out of the log when a run fails"
   - "sends the operator a redacted stack trace"
   - Both failed when redaction was disabled.
8. **IDs:** all 13 tests in `test/ids.test.ts` › Video ID and Callback Nonce, including the alphabet mapping, the excluded letters, and the rejection of external IDs.
9. **Empty run:** `test/run-once.test.ts` › "pipeline.runOnce on an empty database sends one run report to the operator chat and exits cleanly".

**Remaining (not in this ticket's checklist)**

- `/code-review` on 45096e3..HEAD reported 10 findings, none fixed yet (awaiting operator decision):
  - A DB or migration failure is never reported to Telegram.
  - `describeError` drops `error.cause`.
  - Secrets are redacted untrimmed while config trims them.
  - The Telegram adapter is built from the raw env instead of the validated config.
  - Paths resolve from the working directory.
  - `GOCSPX-` client secrets are not redacted.
  - A newer `user_version` is accepted silently.
  - The browser lookup hard-codes Remotion internals.
  - Two smaller cleanups: duplicated DB-path/ConfigError handling and a per-line sort in `redact()`.
- Retrying a Video ID insert on collision (spec, Identifiers) belongs with admission (ticket 02/09).
- Both channel IDs are always required, which follows this ticket's wording. The spec says "the one in use"; this needs a decision together with token selection (spec gap).
- `ENV_FILE` (default `./.env`) is a new variable, not in plan §15 or `.env.example`.
- `SystemProbe` gained `canRunExecutable` and `findBrowser`; the spec lists free RAM and free disk only.

**Update 2026-11-18 (commit 44395f6):** 9 of the 10 review findings are fixed. Five new tests were added (58/58 pass), and an `openDatabase()` handle leak found along the way is fixed too. Still open: the browser lookup mirrors Remotion's internal `node_modules/.remotion` layout; replace it with Remotion's API in ticket 02/11.

**Operator steps**

- Make FFmpeg and FFprobe runnable: on PATH, or via `FFMPEG_PATH` / `FFPROBE_PATH`. They were not found on this machine.
- Set `CHROMIUM_EXECUTABLE_PATH`, or install Remotion's managed browser (ticket 02/11). Until then a real `run-once` exits 78 with "Browser not found".
- Fill `.env` with real values for every key the config check names, including two different channel IDs. The agent did not read or write `.env`.
- Local Node is 22.17. The spec targets Node 24.
