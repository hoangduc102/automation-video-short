# 03: Prerequisite P1: arm64 image runs the walking skeleton

**What to build:** A minimal arm64 container image (Node 24 bookworm-slim, Chromium, FFmpeg, better-sqlite3, the bundled Remotion project) runs the walking skeleton's `run-once` in mock mode and renders one scene, proving the Windows-built code ports to Oracle A1 (ADR-0008).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user story 111.

- [ ] Image builds for arm64 with native modules compiled in a multi-stage build; Chromium flags are set only in the image.
- [ ] `run-once` in mock mode inside the container renders one scene and exits 0.
- [ ] CI (or a documented command) also builds against Node 26.
- [ ] Operator step: run the smoke test on the Oracle A1 instance and record the result in plan §16.
