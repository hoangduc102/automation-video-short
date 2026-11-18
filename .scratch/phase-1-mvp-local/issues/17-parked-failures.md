# 17: Parked Failure lifecycle

**What to build:** Every post-Gate-1 technical failure becomes a Parked Failure the operator can Retry or Discard from Telegram, and untouched ones expire. WIP and bucket slots are released only on Terminal States (ADR-0014).

**Blocked by:** 10 (Azure TTS and Elastic Duration Fitting), 11 (Real render and encode), 16 (Upload resilience: resume, reconciliation, error paths)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 93-95.

- [ ] `FAILED_TTS`, `FAILED_RENDER`, `FAILED_AUTH`, `FAILED_UPLOAD` send a message with Retry and Discard buttons.
- [ ] Retry returns to the failed stage's start (`SCRIPT_APPROVED`, `TTS_DONE`, `APPROVED`) and resets that stage's attempt counter; `FAILED_AUTH` Retry first checks the token.
- [ ] Discard → `ABANDONED`; untouched for `PENDING_TTL_HOURS` → `EXPIRED`.
- [ ] Parked Failures count as In-Flight, keep bucket slot and Topic `in_use`; `publish_at` cleared on entry and reassigned on retry.
- [ ] Topics released from Parked Failures return to ready without `fail_count++`.
