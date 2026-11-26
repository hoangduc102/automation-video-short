# 11: Real render and encode

**What to build:** The single text scene becomes a real Short: the 3-zone grid, karaoke captions, two components, background music with sidechain ducking, SFX, two-pass loudness normalization, H.264 with the bitrate ceiling, size checks, and the 540p proxy for Telegram.

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 68, 69, 72, 73, 77-80.

- [x] Render is fully offline from bundled fonts (including emoji), icons, music, and SFX.
- [x] Header 18% / Dynamic Stage 47% / caption 35% grid; no text in the bottom 20% or right 12% dead zones.
- [x] Karaoke captions 3–4 words per line, active word at 115% in the accent color.
- [x] Two components implemented end to end (e.g. BigNumberCounter and SplitVerdict).
- [x] Audio mix: music at -24 dB with sidechain, SFX at transitions, loudnorm to -14 LUFS / -1.5 dBTP.
- [x] Encode CRF 20, maxrate 4.5 Mbps, 30 FPS, yuv420p, AAC 128k, faststart; re-encode lower above 45 MB; 540p proxy when above `TELEGRAM_MAX_MB`.
- [x] Concurrency 1, per-video timeout kills the browser; pre-render RAM and disk check skips the run with a notice; failures after retries → `FAILED_RENDER`.
- [ ] Only licensed, human-created audio assets, recorded in the assets license file.

## Comments

### 2026-11-26: implemented (not closed)

Operator decisions taken while implementing:

- Fonts are bundled from npm: `@fontsource/inter` and `twemoji-colr-font` (COLR). `@fontsource/noto-color-emoji` was tried and dropped: it is an OpenType-SVG font, and Chrome renders its emoji as blank space.
- The operator supplies the music and SFX files. `assets/audio/` is empty in the repo, so `run-once` and `smoke` stop with a configuration error until licensed files are listed in `assets/LICENSES.md`.

Interpretations (no plan or ADR decision changed):

- Render retries follow ADR-0001 (`render_attempts`, max 2). A failed attempt returns `RENDERING → TTS_DONE` (`note = 'render retry: …'`) and the next run renders again. The second failed attempt parks the video in `FAILED_RENDER`. The render, mix, encode and size checks are one attempt.
- The size ceiling is 45 MB, counting 1 MB as 10^6 bytes (Telegram's 50 MB limit, read conservatively). Above it, the file is re-encoded at `maxrate × 45 MB / size × 0.9`, at most twice. A file still above 45 MB fails the attempt, because plan §8 says the delivered file is always under 45 MB.
- The proxy is 540x960. It is made when `final.mp4` exceeds `TELEGRAM_MAX_MB`. Gate 2 sends it whenever it exists, also on a resend; YouTube always gets `final.mp4`.
- The pre-render check compares free RAM with `MIN_FREE_RAM_MB` and free disk on `DATA_DIR` with `MIN_FREE_DISK_GB`. A shortfall skips the render, which does not count as an attempt, and the Telegram run report says why.
- Loudness: two-pass loudnorm to -14 LUFS. The mix is limited to -2.0 dBTP because AAC raised true peaks by 0.2 dB (measured), so the delivered file meets -1.5 dBTP.

Implementation notes:

- **Render Plan** (`src/render/render-plan.ts`, new GLOSSARY term) is built in the core and passed to the Renderer port:
  - the hook and the scenes run back to back in frames;
  - BigNumberCounter and SplitVerdict have their data shapes checked with Zod; any other component shows its headline;
  - caption lines hold 3–4 words, timed from the Word Boundaries.
  - When an implemented component gets data of the wrong shape, the run report names the scene.
- **Composition** (`remotion/`):
  - Grid constants are in `layout.ts`; Auto-Fit Text is measured on a canvas once the bundled fonts load.
  - The active caption word is drawn at 115% in the accent colour, and each word has room reserved so it never overlaps the next.
  - The Renderer opens its own browser with `host-resolver-rules` that resolve only localhost. The timeout covers bundling, browser launch and rendering, then cancels the render and closes the browser.
- **Audio** (`src/assets/audio-library.ts`): `assets/LICENSES.md` is the asset list. Startup refuses the following:
  - a file not listed;
  - a listed file that is missing;
  - a missing license field;
  - `ai_generated = yes`;
  - no `music` or no `whoosh` file.

  The music track is chosen from the Video ID; a whoosh plays at every scene start.
- **Tests:**
  - `test/render-encode.test.ts` has 22 tests through `runOnce()`.
  - The opt-in `npm run test:render` drives the real Remotion and FFmpeg on generated test tones: codecs, faststart, duration, loudness ±1 LU, true peak, dead zones (pixel check), text in each zone, the 540x960 proxy, and the timeout. It passed 6/6 on Windows with FFmpeg 9.0.2 on PATH; Remotion's bundled FFmpeg lacks `sidechaincompress` and `ebur128`.

Left for other tickets:

- **Ticket 12:**
  - The scriptwriter prompt and the code-side rules for component data shapes. Without them, generated scripts will rarely match the BigNumberCounter and SplitVerdict shapes, and those scenes show their headline (the run report says so).
  - The header icon and Safe Icon Resolver, palettes and backgrounds. The dead-zone pixel test assumes the solid background.
- **Ticket 13:** set `RENDER_TIMEOUT_MS` (20 min now) from the measured render time plus margin.
- **Ticket 18:** crash recovery `RENDERING → TTS_DONE` should not add a third attempt beyond `render_attempts` max 2.

Documentation drift proposed to the operator, not edited:

- Plan §8 lists SFX "whoosh, pop, cash register" at transitions. Only `whoosh` is mixed; `pop` and `cash` are accepted roles in `assets/LICENSES.md` for later use.
- Plan §9 names the header "icon chủ đề, tên thương hiệu". The header shows the category, the title and the progress bar; no field carries a brand name.
- Plan §8 says "-1,5 dBTP" without saying it applies to the delivered file; the code limits the mix to -2.0 dBTP to achieve it.

Operator steps:

1. Put licensed, human-created audio under `assets/audio/` (at least one `music` and one `whoosh` file) and record each in `assets/LICENSES.md` with its evidence. This closes the last checkbox.
2. Run `npm run smoke`, then `deploy/smoke-arm64.sh` (P1 again with the real mix), and listen to one video for the ducking level.
3. Optionally run `npm run test:render` (needs a full FFmpeg on PATH or `FFMPEG_PATH`).
