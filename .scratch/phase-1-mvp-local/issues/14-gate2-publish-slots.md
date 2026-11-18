# 14: Gate 2 complete and Publish Slots

**What to build:** Gate 2 offers every decision the operator needs: publish now, schedule into the next valid Publish Slot, send the script back to Gate 1, or reject. Decisions end in `APPROVED` with a slot (or immediate) ready for upload (ADR-0009, ADR-0015).

**Blocked by:** 08 (Gate 1 complete: Edit Sheet, edit verification, reject rules)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 54-61, 63.

- [ ] Gate 2 shows video or proxy, title, description, tags, `containsSyntheticMedia`, TTS provider, actual duration, and adjacency warnings.
- [ ] Schedule picks the first slot within 14 days honoring `PUBLISH_MIN_LEAD_MIN`, `PUBLISH_MAX_PER_DAY`, and the Weekly Commitment, in the same transaction as the CAS, guarded by the `publish_at` unique index; no slot → Telegram notice, nothing scheduled.
- [ ] Confirmations show New York and Ho Chi Minh times.
- [ ] Publish now checks caps and requires a second confirmation when exceeded.
- [ ] Edit script: `VIDEO_REVIEW → SCRIPT_REVIEW`, keeps bucket slot and Topic, deletes the old render, rotates the nonce, resends Gate 1 with the Edit Sheet; unchanged re-approval re-renders.
- [ ] Reject → `VIDEO_REJECTED` with the shared Topic reject rule.
