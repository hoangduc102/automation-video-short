# 10: Azure TTS and Elastic Duration Fitting

**What to build:** The fake TTS is replaced by Azure with the locked Channel Voice. Word Boundary timings drive scene timing, Elastic Duration Fitting absorbs small drift, an out-of-window result returns the video to Gate 1, and an Azure failure parks the video in `FAILED_TTS` (ADR-0001, ADR-0011, ADR-0017).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 64-67, 70, 71.

- [x] `SCRIPT_APPROVED → TTS_RUNNING → TTS_DONE` with `tts_attempts`; narration is hook followed by scene narrations.
- [x] Azure synthesis with SSML prosody at `TTS_RATE`; Word Boundary ticks converted to ms.
- [x] Fitting adjusts pauses (150–400 ms) first, then rate in a narrow band; persists `tts_rate_pct`, `pause_total_ms`, `duration_ms`.
- [x] Still outside the bucket window → Telegram alert with actual duration and a button returning the video to `SCRIPT_REVIEW`; never reassigned to another bucket.
- [x] Azure character usage counted in `usage_counters` with an 80% alert.
- [x] Azure failure after backoff → `FAILED_TTS` (Retry/Discard handled in ticket 17).
- [x] Opt-in contract test against real Azure.

## Comments

### 2026-11-26: implemented (not closed)

Operator decisions taken while implementing, now in the docs (ADR-0001 and ADR-0011 addenda, GLOSSARY, plan §8, spec):

- Transient Azure failures are retried with backoff inside the run, then on later runs for up to 6 hours from the first failure (plan §8), before `FAILED_TTS`. Authentication and bad-request failures park at once.
- The fitting rate band is `TTS_RATE ± 4` points (`+4%…+12%`).
- The post-TTS duration windows stay fixed per bucket (`22–28s`, `31–39s`, `45–55s`); only word bounds scale with `WPM_BASE` and `PAUSE_MS`.
- `tts_attempts` counts fresh starts of the TTS stage only; a retry run after a transient failure continues the same attempt.

Implementation notes:

- A narration still outside its window is held at `TTS_DONE` with the duration alert's nonce. The alert's button returns it to `SCRIPT_REVIEW` and resends Gate 1 with the Edit Sheet.
- Scene timings reach the renderer as `segments` (from SSML bookmarks) plus `wordBoundaries` in `timings.json`; the Remotion composition consumes them in ticket 11.
- Azure characters are counted per UTC calendar month. Once the month is past 80% of the 500,000 F0 allowance, every synthesis adds a warning to the run report. Azure's own meter is authoritative.
- An Azure 429 cannot be told apart from quota exhaustion, so it is treated as transient.

Not verified:

- The opt-in contract test `test/contract/azure.test.ts` has not been run against real Azure: the agent has no key and must not read `.env`. The operator runs `CONTRACT_AZURE=1 npx vitest run test/contract/azure.test.ts` with `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` set in the shell.

### 2026-11-26: contract test, first operator run

- The operator ran `test/contract/azure.test.ts` against real Azure. Two of three tests passed: the WAV, millisecond word timings, segment starts with the pause, and faster-rate-is-shorter.
- The wrong-key test failed: `kind` was `transient`, expected `auth`. Over the synthesis websocket, Azure closes the connection for a refused key with `ConnectionFailure` (close code 1006), indistinguishable from a network failure.
- Fix (`095612e`): the adapter first exchanges the key for a token at the REST `issueToken` endpoint. That endpoint answers 401/403 for a refused key, which now maps to `auth`. A misspelt region still fails as a network error (`transient`).
- Awaiting the operator's rerun.

### 2026-11-26: acceptance check, closed

Commits since `d672def`:

- `671a432` (feature)
- `ec55e02` (review fixes)
- `0b6cbe5` (docs)
- `095612e` (token exchange)
- `511fd47` (first contract run)

Checks:

- Typecheck: `npx tsc --noEmit`, exit 0.
- Full suite: `npx vitest run --maxWorkers=2`, 283 passed, 0 failed, 17 skipped. The skipped tests are the opt-in contract suites. The run was limited to 2 workers because the machine's free commit memory made more workers fail with out-of-memory at start.

Evidence per criterion (default suite unless marked):

1. **`SCRIPT_APPROVED → TTS_RUNNING → TTS_DONE` with `tts_attempts`; hook then scenes.**
   - `test/tts-duration-fitting.test.ts`: "speaks the hook then each scene in one call at TTS_RATE with PAUSE_MS between them".
   - `test/walking-skeleton.test.ts`: "synthesizes, renders and encodes into pending/{video_id}/, then waits at VIDEO_REVIEW" (state log and `tts_attempts: 1`).
   - "leaves the video approved for the next run when Azure is still down after the backoff": a retry run keeps `tts_attempts`.
2. **Azure synthesis with SSML prosody at `TTS_RATE`; Word Boundary ticks to ms.** Contract suite, operator run against real Azure after `095612e`, 3/3 passed:
   - `test/contract/azure.test.ts`: "returns WAV audio, word timings in milliseconds and each segment’s start, with the pause between them".
   - "speaks a faster rate in less time".
3. **Pauses (150–400 ms) first, then rate in a narrow band; persists `tts_rate_pct`, `pause_total_ms`, `duration_ms`.**
   - `test/tts-duration-fitting.test.ts`, "Elastic Duration Fitting": the 5 tests on shortening and lengthening pauses, speeding up and slowing down within the band, and fitting again from the measured result.
   - "stops at TTS_DONE without rendering, in the same bucket, and alerts with the actual duration": `duration_ms`.
4. **Still outside the window → Telegram alert with actual duration and a button back to `SCRIPT_REVIEW`; same bucket.**
   - `test/tts-duration-fitting.test.ts`, "still outside the window after fitting": 3 tests.
   - "returning an overrun video to Gate 1": 3 tests, through `approver.handleUpdate`.
5. **Azure characters in `usage_counters` with an 80% alert.** `test/tts-duration-fitting.test.ts`, "Azure character usage": 3 tests.
6. **Azure failure after backoff → `FAILED_TTS`.**
   - `test/tts-duration-fitting.test.ts`, "Azure failures": 4 tests: auth parks at once, in-run backoff, retry on the next run, parked after 6 hours.
   - `test/walking-skeleton.test.ts`: "parks the video in FAILED_TTS when synthesis fails".
   - Contract: "rejects a wrong key as an auth error, which is never retried".
7. **Opt-in contract test against real Azure.** `test/contract/azure.test.ts`, gated by `CONTRACT_AZURE=1`; the operator's run after `095612e` passed 3/3.

Safety:

- No `.env`, `data/` or secret is in `d672def..HEAD`.
- No YouTube upload was made; no YouTube code was touched.
- The only external calls the agent made were to Azure, with a dummy all-zero key, to diagnose the auth classification.

Left for other tickets:

- **Ticket 11:** the Remotion composition still reads only `durationMs`. It must use `segments` (scene spans) and `wordBoundaries` (karaoke captions) from `timings.json`.
- **Ticket 17:** Retry from `FAILED_TTS` must reset `tts_attempts`. The 6-hour retry window already restarts on an entry from `FAILED_TTS`.
- **Ticket 18:**
  - Crash recovery's "max 2" counts `tts_attempts`, which now counts fresh starts only (ADR-0001 addendum).
  - A video held at `TTS_DONE` for its duration has no TTL yet; the expiry sweep should decide whether it expires after `PENDING_TTL_HOURS` like a review.

Documentation drift proposed to the operator, not edited:

- Plan §8 still says the pause is at the end of each scene and that scene timing comes from Word Boundaries. The code puts the pause between segments and takes scene starts from SSML bookmarks.
- Plan §11 does not say which month `usage_counters` uses; the code uses the UTC calendar month.

Operator steps: none left for this ticket.
