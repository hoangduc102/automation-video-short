# 02: Walking skeleton: fixture topic to PUBLISHED with fakes

**What to build:** One fake video travels the whole lifecycle on the operator's machine. A fixture Topic with a fixture Source Snapshot is admitted, a fake LLM returns a canned verified script, the video reaches Gate 1 on the real dev Telegram bot, the operator presses Approve, a fake TTS returns silent audio with evenly spaced word timings, a real Remotion + FFmpeg render produces a single text-scene video, Gate 2 shows it, the operator presses Approve and publish, a fake YouTubeClient "uploads" it, and the video ends `PUBLISHED` with a link message. Every later ticket replaces one fake or deepens one step while keeping this path green.

**Blocked by:** 01 (Foundation: config, schema, state machine, Run Lock, ports)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, thin versions of user stories 41-45, 54-55, 64, 72, 78, 86-88, 92, 102.

- [ ] `run-once` admits the fixture Topic (single-draft rule only), stores brief/script/claims, moves to `SCRIPT_REVIEW` before sending the Gate 1 message, and stores `tg_message_id`.
- [ ] `approver` long-polls the dev bot, accepts only `TELEGRAM_CHAT_ID` + allowed user IDs, looks videos up by Callback Nonce from `<action>:<nonce>` callback data, and answers "Nút đã hết hạn" for unknown or state-mismatched nonces.
- [ ] Gate 1 Approve and Reject work via CAS; a double press changes state once.
- [ ] Next `run-once` runs fake TTS then a real Remotion render and FFmpeg encode of one text scene into `pending/{video_id}/`, reaching `VIDEO_REVIEW` and sending the Gate 2 message with the video.
- [ ] Gate 2 Approve and publish moves `APPROVED → UPLOADING → PUBLISHED` through the fake YouTubeClient, records `youtube_video_id`, marks the Topic used, and sends a link.
- [ ] The whole path is covered by one scenario test with fakes, and a manual demo on the dev bot works on Windows.
- [ ] Run report lists the video, state, and step timings.
