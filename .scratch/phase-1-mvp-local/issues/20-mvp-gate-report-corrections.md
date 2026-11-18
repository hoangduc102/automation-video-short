# 20: MVP Gate report and Corrections

**What to build:** The operator can record Corrections for published videos and run a report that evaluates the MVP Gate over the rolling window of the 10 most recent videos that passed Gate 2 (ADR-0018, ADR-0019).

**Blocked by:** 08 (Gate 1 complete: Edit Sheet, edit verification, reject rules), 17 (Parked Failure lifecycle)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 107-109.

- [ ] Command records a Correction (video, optional claim, severity minor/severe, action corrected_in_place/withdrawn, note).
- [ ] Report computes first-pass rate (denominator includes `SCRIPT_REJECTED` and `EXPIRED`), average `edit_ratio`, Correction count, technical failure rate (videos that ever entered `FAILED_TTS`/`FAILED_RENDER`/`FAILED_UPLOAD`, even if retried), and mean LLM cost from `llm_calls`.
- [ ] Window is the 10 most recent videos that passed Gate 2; the report states pass/fail per criterion and notes the manual dead-zone check.
- [ ] A severe Correction or failure rate >= 10% is flagged as a stop-the-line condition.
