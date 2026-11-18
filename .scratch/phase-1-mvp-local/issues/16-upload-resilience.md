# 16: Upload resilience: resume, reconciliation, error paths

**What to build:** Interrupted or failed uploads always end in a defined outcome without duplicates: session status query and resume, Channel Reconciliation when the session is gone, quota waiting, and parking in `FAILED_AUTH` or `FAILED_UPLOAD`.

**Blocked by:** 15 (Real upload to the Test Channel)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 84, 85, 89-91.

- [ ] Ambiguous interruption → empty PUT status query: 308 resumes from `Range` (or byte 0), 200/201 completes, 404 goes to reconciliation, 5xx backs off up to 5 times.
- [ ] Channel Reconciliation scans the uploads playlist (`maxResults=20`) for `ref:{video_id}` with `UPLOAD_RECONCILE_WAIT_MIN` retries, up to 3; not found → `FAILED_UPLOAD`; no automatic new session.
- [ ] `approver` startup runs recovery for every `UPLOADING` video.
- [ ] Stale `publish_at` within the lead time is re-slotted before upload.
- [ ] `quotaExceeded` waits past midnight Pacific; `invalid_grant` → `FAILED_AUTH` with token instructions; network errors retry 5 times then `FAILED_UPLOAD`.
- [ ] YouTube quota counted per Pacific day in `usage_counters`.
- [ ] All outcomes covered by scenario tests with a scripted fake YouTubeClient.
