# 21: Launch guard and Windows Task Scheduler setup

**What to build:** The system can run unattended on the operator's Windows machine, and the first Production Channel upload cannot happen by accident before prerequisites are met (ADR-0012, ADR-0013).

**Blocked by:** 15 (Real upload to the Test Channel)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 106, 110, 114.

- [ ] Uploading with the Production Channel token is refused unless a `gates-locked-<date>` git tag exists and an explicit operator action enables production.
- [ ] Documented (or scripted) registration of two Task Scheduler tasks: `run-once` every 15 minutes with "Do not start a new instance", and `approver` at logon with restart on failure every minute.
- [ ] `dev:loop` command runs the pipeline repeatedly for manual debugging.
- [ ] `WARMUP_MODE` behaviour and how to turn it off after the Warmup Period are documented.
- [ ] Acceptance: `taskkill /F` on approver is followed by an automatic restart.
