# 15: Real upload to the Test Channel

**What to build:** The fake YouTubeClient is replaced: approved videos upload through a resumable session to the Test Channel with explicit metadata, are read back, and are marked `PUBLISHED` (ADR-0005, ADR-0007, ADR-0013).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 82, 83, 86-88, 92.

- [ ] Before every upload, the channel of the loaded token is resolved and compared with the expected channel ID; mismatch stops with an alert.
- [ ] Upload Session URI is persisted before the first byte and redacted in logs.
- [ ] Metadata sets `privacyStatus`, `publishAt` when scheduled, `selfDeclaredMadeForKids=false`, `containsSyntheticMedia` from `SYNTHETIC_MEDIA_FLAG`, and a description with sources, Wikipedia attribution, and a final never-truncated `ref:{video_id}` line (length test).
- [ ] After upload, `videos.list(part=status,snippet)` read-back confirms privacy; `youtube_video_id` recorded; CAS to `PUBLISHED`.
- [ ] Operator step: any real upload, including to the Test Channel, runs only with the operator's explicit permission (AGENTS.md).
