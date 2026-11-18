# 09: Full admission rules and anti-repetition

**What to build:** The pipeline admits new videos exactly as ADR-0009 and ADR-0011 require: WIP and In-Flight limits, the Warmup Period, the Weekly Commitment in New York weeks, Permuted Block bucket assignment, weighted Topic choice without consecutive categories, Angle Type and Structure Template rotation, anti-repetition context, and `component_hash` rejection.

**Blocked by:** 04 (Topic bank and Source Snapshots)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 11-18, 21, 22, 25, 26.

- [ ] Admission checks and the `CREATED` insert run in one `BEGIN IMMEDIATE` transaction.
- [ ] At most one video in `CREATED..SCRIPT_REVIEW`; In-Flight Videos `< MAX_IN_FLIGHT` (1 when `WARMUP_MODE=true`); Weekly Commitment `< WEEKLY_TARGET`, with DST-boundary tests.
- [ ] Each video gets a Duration Bucket from a crypto-random permutation of {25, 35, 50} with `block_no`; slots return to the block only on unpublished Terminal States.
- [ ] Topic choice is weighted by category, excludes used/blocked/cooling-down Topics, and never repeats the previous category.
- [ ] Angle Type and Structure Template differ from the previous video; scriptwriter receives the N=3 anti-repetition context; `component_hash` equal to any of the last 5 videos is rejected.
- [ ] Gate 1 shows Angle Type, Structure Template, and similarity warnings.
