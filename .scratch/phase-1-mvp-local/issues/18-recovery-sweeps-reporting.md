# 18: Startup recovery, sweeps, reporting, heartbeat

**What to build:** Each run cleans up after crashes and stale work, and the operator always knows what the machine did: rollback of in-flight stages, Orphaned Runs, review expiry, reminders, quiet hours, orphaned folders, detailed run reports, and the approver heartbeat.

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 97-99, 101-103.

- [ ] Startup recovery: `TTS_RUNNING → SCRIPT_APPROVED`, `RENDERING → TTS_DONE`; Orphaned Runs → `FAILED_LLM` with note `orphaned`, Topic released, `fail_count++` only on second orphaning.
- [ ] Reviews older than `PENDING_TTL_HOURS` → `EXPIRED` by CAS, files deleted after CAS, nonce rotated, buttons removed, Topic released.
- [ ] One reminder at 50% TTL (`reminder_sent_at`); Gate messages silent during `NOTIFY_QUIET_HOURS` (define and document the format).
- [ ] `pending/{video_id}/` deleted only on Terminal States or discarded renders; orphaned folders swept.
- [ ] Run report: video, state, step timings, models, free RAM and disk, or stack trace.
- [ ] Approver writes heartbeat every minute; pipeline alerts when older than 15 minutes.
- [ ] Scenario tests kill the process in each in-flight state and verify recovery.
