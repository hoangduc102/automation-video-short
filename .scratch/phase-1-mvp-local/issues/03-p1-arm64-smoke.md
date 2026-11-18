# 03: Prerequisite P1: arm64 image runs the walking skeleton

**What to build:** A minimal arm64 container image (Node 24 bookworm-slim, Chromium, FFmpeg, better-sqlite3, the bundled Remotion project) runs the walking skeleton's `run-once` in mock mode and renders one scene, proving the Windows-built code ports to Oracle A1 (ADR-0008).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user story 111.

- [x] Image builds for arm64 with native modules compiled in a multi-stage build; Chromium flags are set only in the image.
- [x] `run-once` in mock mode inside the container renders one scene and exits 0.
- [x] CI (or a documented command) also builds against Node 26.
- [x] Operator step: run the smoke test on the Oracle A1 instance and record the result in plan §16.

## Comments

### 2026-11-18: acceptance

**Commits** (base 27d0bc2):
- f4e1b7f: image, `smoke` command and docs (ticket 03)
- edaf2d2: executable bit on the script
- 6211cc2: hand-off notes
- 01c3ee8: interim A2 result
- 30bf220: operator decision, plan §16 checked

**Evidence per checkbox**

1. **Image builds for arm64; native module compiled in a multi-stage build; Chromium flags only in the image.** Done.
   - The two-stage build ran `docker buildx build --platform linux/arm64` locally under QEMU, and ran on the operator's native arm64 VM through `deploy/smoke-arm64.sh`.
   - Re-checked today: `docker run --platform linux/arm64 --entrypoint node shorts-smoke:node24-arm64 -e ...` printed `arm64 v24.22.3 /app/node_modules/better-sqlite3/build/Release/better_sqlite3.node`. The output also showed `CHROMIUM_FLAGS=--no-sandbox --disable-gpu --disable-dev-shm-usage`, `bundle true` and `uid 1000`.
   - Outside the image, `.env.example` leaves `CHROMIUM_FLAGS` empty, and `src/config/config.ts` defaults it to no flags.
2. **`run-once` in mock mode renders one scene in the container and exits 0.** Done.
   - Local run: `docker run --platform linux/arm64 --shm-size=2g shorts-smoke:node24-arm64 smoke` printed `smoke: ok {..."node":"v24.22.3",...}` and exited 0.
   - Operator's run on native arm64: `deploy/smoke-arm64.sh` printed `smoke: ok {..."node":"v24.22.3",...,"renderSeconds":63}`.
   - Test: `test/run-once.test.ts` › configuration validation › "fails fast when REMOTION_BUNDLE_DIR holds no Remotion bundle".
   - Wording: mock mode is the `smoke` command. It drives `runOnce()` → `approver.handleUpdate()` → `runOnce()` with real SQLite and fake external systems, not a flag on `run-once` itself.
3. **A documented command builds against Node 26.** Done.
   - `deploy/smoke-arm64.sh 26`, documented in `deploy/README.md`.
   - Local detached run: `smoke: ok {..."node":"v26.13.1",...}`, exit 0, `OOMKilled=false`.
   - Operator run: `smoke: ok {..."node":"v26.13.1",...,"renderSeconds":63}`.
   - There is no CI.
4. **Operator step.** Done by the operator on `VM.Standard.A2.Flex`, not A1. On 2026-11-18 the operator decided that this run counts for P1. It is recorded and checked in plan §16.

**Checks**

- `npx tsc --noEmit`: exit 0.
- `npx vitest run`: 4 files, 93 passed, 0 failed, 0 skipped.
- `git log --name-only 27d0bc2..HEAD`: no `.env`, `data/`, key or token files. The only env file touched is `.env.example`, which gains an empty `REMOTION_BUNDLE_DIR=`. The added lines contain no key-like strings.
- No real YouTube upload: `src/` builds only `DryRunYouTubeClient`, in `bin.ts` and `smoke.ts`.

**Drift from the docs (not fixed; for the operator to decide)**

- Plan §13 P1 and this ticket say "Oracle A1". The run was on A2 by operator decision, recorded only in §16.
- `REMOTION_BUNDLE_DIR` is a new variable. It is missing from the ADR-0008 §3 variable list and from plan §15. Proposal: amend ADR-0008 §3 (or plan §15) with it, unset on Windows and `/app/remotion-bundle` in the image. ADR-0008 §3 could also note that a full Chromium runs in Chrome's new headless mode.
- Plan §4 says "CI thử thêm Node 26". There is no CI, so the documented command stands in, which the ticket allows.
- ADR-0008 §4 asks for `* text=auto eol=lf` in `.gitattributes`. This was already missing before ticket 03, and this ticket added only the `Dockerfile` and `.dockerignore` lines.
- No new glossary term is needed. The smoke run is dev tooling, not domain language.

**Left to do**

- Nothing in this ticket.
- P2 (ticket 13) still needs an A1 instance.
- The operator may Stop the A2 instance and delete the untracked `p1-smoke.tgz` from the working directory.

### 2026-11-18: closed

The operator ran `deploy/smoke-arm64.sh` and `deploy/smoke-arm64.sh 26` on `VM.Standard.A2.Flex` (native arm64, Ubuntu 24.04.5). Both printed `smoke: ok` (Node 24.22.3 and 26.13.1, `renderSeconds` 63). The operator decided that this A2 run counts for P1, because A2 is also arm64. P2 must still be measured on A1 (ADR-0008). Recorded and checked in plan §16.

### 2026-11-18: agent work done; operator step left

**Commits:** f4e1b7f (image, `smoke` command, docs), edaf2d2 (executable bit on the script). The base is 27d0bc2.

**Done**

- **`Dockerfile`** (`NODE_VERSION` build arg, default 24):
  - A `build` stage compiles better-sqlite3 with node-gyp against the image's own Node headers, removes its prebuilt binaries, and fails the build unless `build/Release/better_sqlite3.node` is the addon that loads.
  - A `runtime` stage installs the plan §4 apt packages, bundles Remotion once into `REMOTION_BUNDLE_DIR=/app/remotion-bundle` (plan §9), and runs as the `node` user.
  - `CHROMIUM_EXECUTABLE_PATH`, `CHROMIUM_FLAGS`, `FFMPEG_PATH` and `FFPROBE_PATH` are set only here.
- **`.dockerignore`** is an allowlist, so `.env` and `data/` never enter the build context.
- **`smoke` command** (`npm run smoke`, and the image's default `CMD`). In a fresh temporary data directory:
  - `runOnce()` scripts the fixture Topic to Gate 1.
  - `approver.handleUpdate()` presses "Duyệt kịch bản".
  - A second `runOnce()` narrates (silent TTS), renders one text scene with Remotion and Chromium, and encodes it with FFmpeg up to Gate 2.
  - Telegram is in memory and YouTube is the dry run. No `.env` or secret is read.
  - Exit 0 only when the video is in `VIDEO_REVIEW` and `final.mp4` exists and was sent.
- **Renderer:**
  - It uses Chrome's new headless mode for any browser other than Remotion's Chrome Headless Shell.
  - It uses the prebuilt bundle when `REMOTION_BUNDLE_DIR` is set.
  - Configuration fails fast when that folder holds no bundle.
- **Docs:**
  - `deploy/smoke-arm64.sh [node-version]` and `deploy/README.md` cover the commands and the A1 operator step.
  - Plan §16 has an unchecked P1 entry for the result.
- `tsx` moved to `dependencies`, because the image runs the TypeScript sources with it.

**Evidence per checkbox**

1. **Image and native module:** built for `linux/arm64` on Docker Desktop (QEMU) for Node 24.22.3 and Node 26.13.1. The build logs print `better-sqlite3 addon: /app/node_modules/better-sqlite3/build/Release/better_sqlite3.node` and `bundle-remotion: /app/remotion-bundle`.
2. **Smoke inside the container:** `docker run --platform linux/arm64 --shm-size=2g shorts-smoke:node24-arm64 smoke` printed `smoke: ok {"platform":"linux-arm64","node":"v24.22.3",...,"durationMs":23834,"renderSeconds":360}` and exited 0.
   - On Windows, `npm run smoke` passed with the bundle made per process and with a prebuilt one.
   - `test/run-once.test.ts` covers "fails fast when REMOTION_BUNDLE_DIR holds no Remotion bundle".
   - `npm test`: 93/93. `tsc --noEmit` exits 0.
3. **Node 26:** `deploy/smoke-arm64.sh 26`. The Node 26.13.1 container printed `smoke: ok {"platform":"linux-arm64","node":"v26.13.1",...,"renderSeconds":440}` and exited 0 (run detached). There is no CI yet, so this is the documented command.
4. **Operator step:** open. On the A1 instance, run `deploy/smoke-arm64.sh` and record the date, the Node version and the `smoke: ok` line (or the failure) in plan §16.

**Notes**

- Render times under QEMU mean nothing; only A1 numbers count (P2).
- Three attached runs of the Node 26 smoke on Docker Desktop lost the connection mid-render (`error waiting for container: unexpected EOF`). Once, the Docker Desktop engine itself went down. The detached run passed with `OOMKilled=false`. This looks like a Docker Desktop and QEMU problem on this machine, not the image. Watch for it on A1.
- 2026-11-18, interim run on `VM.Standard.A2.Flex` (native arm64, Ubuntu 24.04.5): `deploy/smoke-arm64.sh` and `deploy/smoke-arm64.sh 26` both printed `smoke: ok` (Node 24.22.3 and 26.13.1, `renderSeconds` 63). Recorded in plan §16. The operator has no A1 instance yet; P1 stays open until the run is repeated on A1, unless the operator decides A2 counts.
- ADR-0008 §4 asks for `* text=auto eol=lf` in `.gitattributes`. The file still covers only `*.sh`, plus `Dockerfile` and `.dockerignore` added here. The global rule is left for a separate change.
