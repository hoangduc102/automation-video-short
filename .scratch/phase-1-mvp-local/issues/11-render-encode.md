# 11: Real render and encode

**What to build:** The single text scene becomes a real Short: the 3-zone grid, karaoke captions, two components, background music with sidechain ducking, SFX, two-pass loudness normalization, H.264 with the bitrate ceiling, size checks, and the 540p proxy for Telegram.

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 68, 69, 72, 73, 77-80.

- [ ] Render is fully offline from bundled fonts (including emoji), icons, music, and SFX.
- [ ] Header 18% / Dynamic Stage 47% / caption 35% grid; no text in the bottom 20% or right 12% dead zones.
- [ ] Karaoke captions 3–4 words per line, active word at 115% in the accent color.
- [ ] Two components implemented end to end (e.g. BigNumberCounter and SplitVerdict).
- [ ] Audio mix: music at -24 dB with sidechain, SFX at transitions, loudnorm to -14 LUFS / -1.5 dBTP.
- [ ] Encode CRF 20, maxrate 4.5 Mbps, 30 FPS, yuv420p, AAC 128k, faststart; re-encode lower above 45 MB; 540p proxy when above `TELEGRAM_MAX_MB`.
- [ ] Concurrency 1, per-video timeout kills the browser; pre-render RAM and disk check skips the run with a notice; failures after retries → `FAILED_RENDER`.
- [ ] Only licensed, human-created audio assets, recorded in the assets license file.
