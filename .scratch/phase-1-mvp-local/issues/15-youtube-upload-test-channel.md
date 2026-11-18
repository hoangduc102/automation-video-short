# 15: Real upload to the Test Channel

**What to build:** The fake YouTubeClient is replaced: approved videos upload through a resumable session to the Test Channel with explicit metadata, are read back, and are marked `PUBLISHED` (ADR-0005, ADR-0007, ADR-0013).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-human

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 82, 83, 86-88, 92.

- [x] Before every upload, the channel of the loaded token is resolved and compared with the expected channel ID; mismatch stops with an alert.
- [x] Upload Session URI is persisted before the first byte and redacted in logs.
- [x] Metadata sets `privacyStatus`, `publishAt` when scheduled, `selfDeclaredMadeForKids=false`, `containsSyntheticMedia` from `SYNTHETIC_MEDIA_FLAG`, and a description with sources, Wikipedia attribution, and a final never-truncated `ref:{video_id}` line (length test).
- [x] After upload, `videos.list(part=status,snippet)` read-back confirms privacy; `youtube_video_id` recorded; CAS to `PUBLISHED`.
- [ ] Operator step: any real upload, including to the Test Channel, runs only with the operator's explicit permission (AGENTS.md).

**Agent notes (2026-11-18):** `HttpYouTubeClient` (raw `fetch`) is wired into `approver`, bound to `YT_TEST_TOKEN_FILE` and `YT_TEST_EXPECTED_CHANNEL_ID` until ticket 21. Scenario tests cover the guard, URI persistence and redaction, metadata, read-back and description length on the fake. The adapter itself was only checked against a stubbed `fetch`; no real upload was made. Remaining: the operator runs one approved upload to the Test Channel when they choose to.
