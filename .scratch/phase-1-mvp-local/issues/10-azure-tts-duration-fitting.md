# 10: Azure TTS and Elastic Duration Fitting

**What to build:** The fake TTS is replaced by Azure with the locked Channel Voice. Word Boundary timings drive scene timing, Elastic Duration Fitting absorbs small drift, an out-of-window result returns the video to Gate 1, and an Azure failure parks the video in `FAILED_TTS` (ADR-0001, ADR-0011, ADR-0017).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-agent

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
