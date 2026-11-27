# Deploy

Phase 1 runs natively on Windows (ADR-0008). This folder holds only what prerequisites P1
and P2 need before Phase 2: the minimal `arm64` image (`../Dockerfile`) and its smoke test.
Bash scripts live only here (ADR-0008 §4).

## P1: arm64 smoke test

`smoke` runs the walking skeleton on mock data in a fresh temporary data directory:
`run-once` scripts the fixture Topic to Gate 1, the approver handles an "approve script"
press, and a second `run-once` narrates (silent TTS), renders one scene with Remotion and
Chromium, and encodes it with FFmpeg up to Gate 2. Telegram is in memory, YouTube is the
dry run, and no `.env` or secret is read. It prints `smoke: ok {...}` and exits 0, or
prints `smoke: FAILED: <reason>` and exits 1.

Since ticket 11 the smoke video is mixed with the bundled music and SFX, so `assets/audio/`
needs at least one `music` and one `whoosh` file recorded in `assets/LICENSES.md` before the
smoke test (or any `run-once`) can start; otherwise it stops with a configuration error.
`assets/audio/` is not in git (the files are licensed for use, not redistribution), so copy
it onto a fresh checkout before building the image.

The pre-render check also applies: with less than `MIN_FREE_RAM_MB` (3000) free RAM or
`MIN_FREE_DISK_GB` (5) free on the temporary folder's drive, the render is skipped and the
smoke run fails. On a busy machine, lower them for the smoke run only:

```powershell
$env:MIN_FREE_RAM_MB = '1000'; $env:MIN_FREE_DISK_GB = '1'; npm run smoke
```

```bash
deploy/smoke-arm64.sh
```

Forward check against Node 26 (plan §4: CI also tries Node 26):

```bash
deploy/smoke-arm64.sh 26
```

The same command, without Docker, on the Windows machine:

```bash
npm run smoke
```

### Image notes

- Two stages: `build` compiles `better-sqlite3` with node-gyp against the image's own Node
  headers (`npm_config_nodedir=/usr/local`), removes its prebuilt binaries, and fails unless
  the compiled addon is the one loaded; `runtime` copies `node_modules`, installs the plan §4
  apt packages, and runs as the non-root `node` user.
- The Remotion project is bundled once at image build into `REMOTION_BUNDLE_DIR`
  (`/app/remotion-bundle`, plan §9); on Windows it stays unset and the Renderer bundles once
  per process. `npm run smoke` with `REMOTION_BUNDLE_DIR` set uses a prebuilt bundle there too.
- `smoke` keeps its temporary data directory (the path is printed first) so the final video
  can be inspected; delete old `shorts-smoke-*` folders when done.
- `CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium` and
  `CHROMIUM_FLAGS=--no-sandbox --disable-gpu --disable-dev-shm-usage` are set only in the
  image (ADR-0008 §3). The Renderer runs any browser other than Remotion's Chrome Headless
  Shell (so the image's full Chromium) in Chrome's new headless mode.
- On an amd64 machine Docker emulates arm64 with QEMU: the smoke test proves the image
  builds and runs, but its render time means nothing. Only Oracle A1 numbers count (P2).

### Operator step on Oracle A1

On the A1 instance (native arm64), from a checkout of the repository:

```bash
deploy/smoke-arm64.sh
```

Record the date, the `smoke: ok` line (Node version, `renderSeconds`) or the failure in
plan §16.
