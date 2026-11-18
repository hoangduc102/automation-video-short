# 19: Prerequisite P3: upload contract tests on the Test Channel

**What to build:** An opt-in contract suite exercises the real YouTube API on the Test Channel to confirm the resumable-upload behaviour the code relies on and to measure uploads-playlist propagation delay.

**Blocked by:** 16 (Upload resilience: resume, reconciliation, error paths)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user story 113.

- [ ] Suite runs only when an explicit opt-in variable is set and only against the Test Channel token; the channel guard is asserted.
- [ ] Covers four interruption scenarios: before first byte, mid-transfer, after last byte before response, invalid URI.
- [ ] Measures how long private and scheduled uploads take to appear in the uploads playlist and proposes `UPLOAD_RECONCILE_WAIT_MIN`.
- [ ] Operator step: grant explicit permission for each run (AGENTS.md); record results in plan §16 and set `UPLOAD_RECONCILE_WAIT_MIN`.
