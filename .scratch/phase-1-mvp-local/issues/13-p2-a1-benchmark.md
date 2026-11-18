# 13: Prerequisite P2: Oracle A1 render benchmark

**What to build:** A benchmark command renders a 55-second video at concurrency 1 and reports wall time and peak RAM, so the operator can confirm on Oracle A1 that the median render time stays under 12 minutes before Experiment Video 1.

**Blocked by:** 03 (Prerequisite P1: arm64 image runs the walking skeleton), 12 (Complete component library)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user story 112.

- [ ] Benchmark command renders a representative 55 s video (50 s bucket, upper window) and prints wall time, peak RAM, and CPU temperature when available.
- [ ] Runs inside the arm64 image from ticket 03.
- [ ] Operator step: run on Oracle A1 several times, record the median and peak RAM in plan §16; a median >= 12 minutes stops the launch until the VPS plan is revisited.
