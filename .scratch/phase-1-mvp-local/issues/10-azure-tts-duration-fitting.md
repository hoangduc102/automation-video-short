# 10: Azure TTS and Elastic Duration Fitting

**What to build:** The fake TTS is replaced by Azure with the locked Channel Voice. Word Boundary timings drive scene timing, Elastic Duration Fitting absorbs small drift, an out-of-window result returns the video to Gate 1, and an Azure failure parks the video in `FAILED_TTS` (ADR-0001, ADR-0011, ADR-0017).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 64-67, 70, 71.

- [ ] `SCRIPT_APPROVED → TTS_RUNNING → TTS_DONE` with `tts_attempts`; narration is hook followed by scene narrations.
- [ ] Azure synthesis with SSML prosody at `TTS_RATE`; Word Boundary ticks converted to ms.
- [ ] Fitting adjusts pauses (150–400 ms) first, then rate in a narrow band; persists `tts_rate_pct`, `pause_total_ms`, `duration_ms`.
- [ ] Still outside the bucket window → Telegram alert with actual duration and a button returning the video to `SCRIPT_REVIEW`; never reassigned to another bucket.
- [ ] Azure character usage counted in `usage_counters` with an 80% alert.
- [ ] Azure failure after backoff → `FAILED_TTS` (Retry/Discard handled in ticket 17).
- [ ] Opt-in contract test against real Azure.
