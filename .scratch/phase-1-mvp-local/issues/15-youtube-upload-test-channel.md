# 15: Real upload to the Test Channel

**What to build:** The fake YouTubeClient is replaced: approved videos upload through a resumable session to the Test Channel with explicit metadata, are read back, and are marked `PUBLISHED` (ADR-0005, ADR-0007, ADR-0013).

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 82, 83, 86-88, 92.

- [x] Before every upload, the channel of the loaded token is resolved and compared with the expected channel ID; mismatch stops with an alert.
- [x] Upload Session URI is persisted before the first byte and redacted in logs.
- [x] Metadata sets `privacyStatus`, `publishAt` when scheduled, `selfDeclaredMadeForKids=false`, `containsSyntheticMedia` from `SYNTHETIC_MEDIA_FLAG`, and a description with sources, Wikipedia attribution, and a final never-truncated `ref:{video_id}` line (length test).
- [x] After upload, `videos.list(part=status,snippet)` read-back confirms privacy; `youtube_video_id` recorded; CAS to `PUBLISHED`.
- [x] Operator step: any real upload, including to the Test Channel, runs only with the operator's explicit permission (AGENTS.md).

**Agent notes (2026-11-18):** `HttpYouTubeClient` (raw `fetch`) is wired into `approver`, bound to `YT_TEST_TOKEN_FILE` and `YT_TEST_EXPECTED_CHANNEL_ID` until ticket 21. Scenario tests cover the guard, URI persistence and redaction, metadata, read-back and description length on the fake. The adapter itself was only checked against a stubbed `fetch`; no real upload was made. 

**Operator run (2026-11-18):** with the operator's permission, video `wxz02b8jvwez` went through both gates and was uploaded to the Test Channel as YouTube `ZdGaqS7CUnY` on the first attempt (`APPROVED → UPLOADING → PUBLISHED`, no error, no Upload Session URI in `approver.log`). The operator checked YouTube Studio: public, not made for kids, category Education, tags as sent, description with sources ending in `ref:wxz02b8jvwez`, and "Altered content" set to Yes.

## Comments

**2026-11-18 — acceptance review**

Commits (`2cfca89..HEAD`): `4a9b091` feat(upload) (ticket 15), `15d13f0` first close-out.

Evidence per checkbox:

1. Channel guard: `test/youtube-upload.test.ts` › "resolves the channel of the loaded token before opening an Upload Session on the Test Channel", "stops before any videos.insert and alerts the operator when the token belongs to another channel".
2. Upload Session URI: `test/youtube-upload.test.ts` › "persists the Upload Session URI before the first byte is sent", "keeps the Upload Session URI out of the log, Telegram and the stored error"; `test/run-once.test.ts` › "keeps tokens, keys and Upload Session URIs out of the log when a send fails".
3. Metadata: `test/youtube-upload.test.ts` › "uploads a scheduled video as private with its publishAt, and confirms both on read-back", "sends no publishAt for a video published now", "sets containsSyntheticMedia from SYNTHETIC_MEDIA_FLAG", "fits 5000 bytes with sources, the Wikipedia attribution and an untruncated final ref line"; `test/walking-skeleton.test.ts` › "uploads through the YouTube port, records the YouTube ID, marks the Topic used and sends a link".
4. Read-back and PUBLISHED: `test/youtube-upload.test.ts` › "does not mark the video PUBLISHED when YouTube holds another privacyStatus than the one sent", "… another publishAt than the one sent"; `test/walking-skeleton.test.ts` › "uploads through the YouTube port, …", "records the YouTube ID as soon as the upload completes, even when the read-back fails".
5. Operator step: the operator's own run on 2026-11-18 (video `wxz02b8jvwez` → `ZdGaqS7CUnY`, checked in YouTube Studio); confirmed by the operator on 2026-11-19.

Checks: `npx tsc --noEmit` exit 0; `npx vitest run` 5 files, 103 passed, 0 failed, 0 skipped. No `.env`, `data/` or secret-shaped strings in `2cfca89..HEAD`. The only real YouTube upload was the operator's run above; the agent probed `HttpYouTubeClient` only with a stubbed `fetch`.

Code review (high, not fixed, awaiting the operator): (1) a 200/201 session response with an unparsable body loses the video ID, so a later Retry could duplicate; (2) read-back does not confirm `containsSyntheticMedia`; (3) a 401 is not retried after a refresh and maps to `other`; (4) `uploadTarget` duplicates the flat token/channel fields; (5) `DryRunYouTubeClient` reports a channel no guard accepts; (6) no automated test for `HttpYouTubeClient` (deferred to ticket 19 by the operator); (7) unused `'production'` branch and `fetch` option.

Follow-up (2026-11-19): finding 2 fixed with the operator's agreement. The read-back now also requires `containsSyntheticMedia` to equal the value sent, and a missing value counts as a mismatch; tests "does not mark the video PUBLISHED when YouTube does not hold the synthetic-media disclosure sent (ADR-0006)" and "… when the read-back omits the synthetic-media disclosure". `npx vitest run`: 105 passed. Findings 1 and 3 go to ticket 16; 4 and 7 to ticket 21; 6 to ticket 19.

Operator step confirmed by the operator on 2026-11-19.

Remaining: record the verbatim YouTube Studio AI-disclosure wording and date in plan §16 (ADR-0006); doc drift listed in the acceptance reply.
