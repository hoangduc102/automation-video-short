# 11: Real render and encode

**What to build:** The single text scene becomes a real Short: the 3-zone grid, karaoke captions, two components, background music with sidechain ducking, SFX, two-pass loudness normalization, H.264 with the bitrate ceiling, size checks, and the 540p proxy for Telegram.

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 68, 69, 72, 73, 77-80.

- [x] Render is fully offline from bundled fonts (including emoji), icons, music, and SFX.
- [x] Header 18% / Dynamic Stage 47% / caption 35% grid; no text in the bottom 20% or right 12% dead zones.
- [x] Karaoke captions 3–4 words per line, active word at 115% in the accent color.
- [x] Two components implemented end to end (e.g. BigNumberCounter and SplitVerdict).
- [x] Audio mix: music at -24 dB with sidechain, SFX at transitions, loudnorm to -14 LUFS / -1.5 dBTP.
- [x] Encode CRF 20, maxrate 4.5 Mbps, 30 FPS, yuv420p, AAC 128k, faststart; re-encode lower above 45 MB; 540p proxy when above `TELEGRAM_MAX_MB`.
- [x] Concurrency 1, per-video timeout kills the browser; pre-render RAM and disk check skips the run with a notice; failures after retries → `FAILED_RENDER`.
- [x] Only licensed, human-created audio assets, recorded in the assets license file.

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
- Loudness: two-pass loudnorm to -14 LUFS, with the true-peak limit adjusted until the AAC-encoded mix meets -1.5 dBTP (see the 2026-11-27 entry).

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

### 2026-11-27: audio assets added

The operator downloaded the assets, and the agent checked the four Freesound pages and recorded every file in `assets/LICENSES.md`.

- **Music:** four YouTube Studio Audio Library tracks, chosen by the operator: The Soundlings ("Badinerie", "Deepest Part", "Forever Leaving You") and half.cool ("Humoresque").
  - The MP3 encoder tag is "Google".
  - The license type (standard license or CC BY) can only be read in YouTube Studio, so it is recorded as "type to confirm in YouTube Studio".
  - The Audio Library help page does not say how tracks are made ("không tìm thấy").
- **Whoosh (CC0, recorded on stated microphones):** Kinoton "Whoosh #1", Sadiquecat "Stick - Whoosh 1", xkeril "Whoosh stereo light". NearTheAtmoshphere "Power Up" (CC0) is kept with role `pop`; it is not mixed yet.
- **Removed:** "Swish Single 4" (393811). The author account is deleted and the page says nothing about how it was made.
- **Not in git:** `assets/audio/` is git-ignored, because the files are licensed for use, not redistribution. Docker copies them from the working tree.

Operator decision: all four music tracks are kept, although two are lively classical pieces and plan §8 names Dark Ambient. Plan drift, not edited.

Fix found by the first smoke with real music: AAC raised true peaks on heavily mastered tracks by 1.4–3 dB, so the fixed -2.0 dBTP mix limit failed (+1.3 dBTP delivered). `FfmpegEncoder.mixAudio` now works in a loop, at most 4 passes:
1. It encodes the mix as AAC 128k, with the same settings as `encode`.
2. It measures the true peak.
3. If the peak is above -1.5 dBTP, it lowers the loudnorm limit by the excess plus 0.3 dB and mixes again.

New opt-in render test: each bundled track mixed under the speech-like narration with SFX must meet -14 LUFS ±1 and -1.5 dBTP after AAC. The old mixer failed it on "Deepest Part" (-1.4 dBTP); the new one passes 10/10.

A music-only mix (silent narration, as in the smoke run) can come out up to about 1.6 LU under -14 on a heavily mastered track, because meeting the peak needs that much limiting. Real videos always carry narration.

Smoke: `npm run smoke` passed. It needed `MIN_FREE_RAM_MB=1000 MIN_FREE_DISK_GB=1` because this machine had 2.3 GB of free RAM and drive C: had 2.0 GB free. The smoke run now takes these two thresholds from the environment. Result: 24.8 s, 1.3 MB, rendered in 54 s, -14.8 LUFS, -1.7 dBTP.

Operator steps left:
1. In YouTube Studio's Audio Library, read the License type of the four tracks. Replace "type to confirm in YouTube Studio" in `assets/LICENSES.md`, and save the screenshots named in the evidence column. A CC BY track needs credit in every video description that uses it.
2. Listen to the smoke video.
3. `run-once` uses the default thresholds. With this machine's current free RAM (2.3 GB), renders are skipped with a notice. Free memory, or set `MIN_FREE_RAM_MB` in `.env` (the agent does not edit `.env`). The disk check looks at the drive that holds `DATA_DIR`, not the temporary folder.

### 2026-11-27: closed

The operator confirmed in YouTube Studio that all four music tracks use the standard Audio Library license with no attribution required. `assets/LICENSES.md` now records this; the evidence column asks for a screenshot to keep with the license evidence. All checkboxes are done.

Left for other tickets: as listed in the 2026-11-26 entry (12: component data rules and prompt, icons, palettes, backgrounds; 13: render timeout from the benchmark; 18: crash recovery and `render_attempts`).

Operator steps left: keep the Studio screenshots; free RAM or set `MIN_FREE_RAM_MB` in `.env` before unattended runs on this machine.

### 2026-12-02: acceptance

Base `99e6786`. Commits in this ticket:

- `861f592`: render, mix, encode
- `57838e5`: review fixes
- `bd4bdea`: AAC true-peak fix and audio assets
- `e0b5e97`: first close
- `9243850`, `67d3c32`: license evidence location
- `a6c352c`: acceptance tests for emoji, the caption word and ducking

Evidence per checkbox. Test names are quoted from the test files. `render-encode` is `test/render-encode.test.ts`, which goes through `runOnce()`; `real-render` is `test/render/real-render.render.ts` (`npm run test:render`, real Remotion and FFmpeg).

1. **Offline render from bundled fonts (including emoji), icons, music and SFX.**
   - real-render "draws color emoji from the bundled font and enlarges the active caption word to 115% in the accent color". It requires Twemoji's #55ACEE. With the bundled font import removed, it failed: the mean blue was 21 levels off, because Chrome fell back to the system emoji font.
   - `bundle-remotion` produced 22 `.woff2` files inside the bundle (Inter subsets plus Twemoji, 476 KB). A grep found no `http(s)://` URL in `remotion/`, `src/render/` or the renderer.
   - Every real-render test runs with `host-resolver-rules` resolving only localhost.
   - Music and SFX come from `assets/` only: render-encode "mixes the narration with the licensed music and a whoosh at each scene start, then encodes that mix", and "refuses to run when %s, before doing any work" (6 cases).
   - Icons: ticket 11 draws no icon set, only one inline SVG check mark. The icon set and Safe Icon Resolver belong to ticket 12.
2. **3-zone grid; no text in the dead zones.**
   - real-render "draws nothing but the background in the bottom 20% and the right 12% of any frame", and "draws text in the header, the Dynamic Stage and the caption zone".
   - render-encode "lays out the hook and every scene back to back over the whole narration at 1080x1920, 30 FPS".
3. **Karaoke captions.**
   - render-encode "splits each scene’s words into caption lines of 3–4 words that never span two scenes", and "times each caption word from its Word Boundary, so the active word follows the voice".
   - real-render "draws color emoji … 115% in the accent color" requires a width ratio of 1.1–1.2. With the scale set to 1 it failed (ratio 1).
4. **Two components end to end.**
   - render-encode "carries the data of the two implemented components and falls back to the headline for the others", and "says so in the run report when an implemented component’s data does not fit and the headline is shown".
   - real-render "draws text in the header, the Dynamic Stage and the caption zone".
5. **Audio mix.**
   - real-render "ducks the music under the voice and keeps it about 24 dB below the voice". With the sidechain disabled it failed (-0.7 dB of ducking).
   - real-render "normalizes the mix to -14 LUFS ±1 LU with the true peak at or below -1.5 dBTP", and "meets -14 LUFS and -1.5 dBTP after AAC with %s" (4 bundled tracks).
   - render-encode "mixes the narration with the licensed music and a whoosh at each scene start, then encodes that mix".
6. **Encode, size ceiling and proxy.**
   - real-render "produces an H.264 + AAC 1080x1920 30 FPS yuv420p faststart file whose duration matches the narration", and "makes a 540x960 H.264 proxy".
   - render-encode:
     - "sends the original to Gate 2 and makes no proxy when it fits TELEGRAM_MAX_MB"
     - "re-encodes at a lower maxrate when the file exceeds 45 MB and keeps the smaller file"
     - "fails the render attempt when the file is still above 45 MB after two re-encodes"
     - "resends the original when TELEGRAM_MAX_MB was lowered after the render, never a missing proxy"
     - "sends a 540p proxy to Gate 2 when the original exceeds TELEGRAM_MAX_MB, also on a resend"
   - `ffprobe` and the x264 settings in the smoke video gave `crf=20.0`, `vbv_maxrate=4500`, `vbv_bufsize=9000`, AAC LC 129.6 kb/s, and moov before mdat.
7. **Concurrency, timeout, RAM/disk check, FAILED_RENDER.**
   - `concurrency: 1` is passed to `renderMedia` in `src/adapters/remotion-renderer.ts`. The operator accepted this code-only evidence on 2026-12-02.
   - real-render "kills the browser when the per-video timeout elapses". `tasklist` found 0 `chrome-headless-shell.exe` processes after the suite.
   - render-encode "skips the render with a notice while free RAM is below MIN_FREE_RAM_MB, then renders once there is room", and "skips the render with a notice while free disk is below MIN_FREE_DISK_GB".
   - render-encode "returns a failed render to TTS_DONE and the next run renders it again", "parks the video in FAILED_RENDER when the second attempt fails too", and "treats a failed audio mix as a failed render attempt".
   - `test/walking-skeleton.test.ts` "parks the video in FAILED_RENDER when rendering fails on both attempts".
8. **Licensed, human-created audio recorded in the license file.**
   - `assets/LICENSES.md` has 8 rows. The 4 Audio Library tracks use the standard license with no attribution; the operator checked this in YouTube Studio and keeps screenshots in Drive. The operator also confirmed on 2026-12-02 that the tracks are human-created. The 4 Freesound recordings are CC0, recorded with stated microphones.
   - `loadAudioLibrary('assets')` gave 4 music tracks and 3 whooshes.
   - render-encode "refuses to run when %s, before doing any work".

Results on 2026-12-02:

- `npm run typecheck`: clean.
- `npx vitest run`: 15 files passed, 4 skipped; 305 tests passed, 0 failed, 17 skipped.
- `npm run test:render`: 12 passed, 0 failed.
- `deploy/smoke-arm64.sh` (QEMU): `smoke: ok`, linux-arm64, Node 24.23.0.

Safety:

- No `.env`, `data/`, secret file or key-shaped string is in `99e6786..HEAD`.
- No YouTube code was changed, and no YouTube upload was made (smoke uses the dry-run client).

Drift from the docs, proposed and not edited:

- **Plan §8:**
  - It lists SFX "whoosh, pop, cash register" at transitions; only whoosh is mixed.
  - It names the music "Dark Ambient"; the operator kept two lively classical tracks.
  - "-1,5 dBTP" is met on the delivered AAC file by an adaptive limit. A music-only mix can land up to about 1.6 LU under -14.
  - A file still above 45 MB after two re-encodes fails the attempt. The plan only says to re-encode.
  - 1 MB is read as 10^6 bytes.
- **Plan §9:**
  - The header has no topic icon or brand name (the icon is ticket 12; no field carries a brand).
  - The timeout is a fixed 20 min until ticket 13 measures render time.
- **ADR-0001** says `render_attempts` max 2 but not how a failed attempt continues. The code returns `RENDERING → TTS_DONE` with note `render retry: …` and parks the video on the second failure. Proposed: an ADR-0001 addendum, as was done for TTS in ticket 10.
- **GLOSSARY:** "Render Plan" was added in this ticket. Proposed terms: "Dynamic Stage" and "Dead Zone" (plan §9 vocabulary used across code and tests).

Remaining (other tickets): 12 (component data rules and prompt, icons, palettes, backgrounds), 13 (render timeout from the benchmark), 18 (crash recovery against `render_attempts`).

Operator steps:

1. Before unattended runs, set `MIN_FREE_RAM_MB` in `.env` or free RAM.
2. Check the dead zones on a real phone with the first real video (plan §9; a manual MVP Gate item).
3. Listen to one real Gate 2 video for the ducking level.
